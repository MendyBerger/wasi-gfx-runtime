// Generates `temp/starling-webgpu.js`, which js-webgpu imports in place of `wasi:webgpu/webgpu`.
// js-webgpu is written against jco's JS representation of WIT values, and StarlingMonkey's differs for enums, flags, variant tags and nested options.
// The generated module re-exports StarlingMonkey's module, and wraps each function whose parameters or result contain one of those types so that it converts between the two.
import { execFileSync } from "child_process";
import fs from "fs";

const INTERFACE = "wasi:webgpu/webgpu@0.3.0-rc.2";

const resolve = JSON.parse(execFileSync("wasm-tools", ["component", "wit", "--json", "../wit"], { maxBuffer: 1 << 28 }));
const packageIndex = resolve.packages.findIndex(p => p.name === "wasi:webgpu@0.3.0-rc.2");
const iface = resolve.interfaces.find(i => i.name === "webgpu" && i.package === packageIndex);

function camel(name) {
    return name.split("-").map((part, i) => i === 0 ? part : part[0].toUpperCase() + part.slice(1)).join("");
}

function pascal(name) {
    const c = camel(name);
    return c[0].toUpperCase() + c.slice(1);
}

// A descriptor of how to convert a value of a type, or null if both representations are the same.
const descriptors = new Map();
function describe(type) {
    if (typeof type === "string") {
        return null;
    }
    if (descriptors.has(type)) {
        return descriptors.get(type);
    }
    const kind = resolve.types[type].kind;
    let d = null;
    if (kind === "resource" || "handle" in kind) {
        d = null;
    } else if ("type" in kind) {
        d = describe(kind.type);
    } else if ("enum" in kind) {
        d = { kind: "enum", cases: kind.enum.cases.map(c => c.name) };
    } else if ("flags" in kind) {
        d = { kind: "flags", flags: kind.flags.flags.map(f => camel(f.name)) };
    } else if ("variant" in kind) {
        d = { kind: "variant", cases: kind.variant.cases.map(c => [c.name, camel(c.name), c.type === null ? null : describe(c.type)]) };
    } else if ("option" in kind) {
        const inner = describe(kind.option);
        const nested = typeof kind.option === "number" && isOption(kind.option);
        d = inner === null && !nested ? null : { kind: "option", inner, nested };
    } else if ("record" in kind) {
        const fields = kind.record.fields.map(f => [camel(f.name), describe(f.type)]).filter(([, fd]) => fd !== null);
        d = fields.length === 0 ? null : { kind: "record", fields };
    } else if ("list" in kind) {
        const inner = describe(kind.list);
        d = inner === null ? null : { kind: "list", inner };
    } else if ("tuple" in kind) {
        const types = kind.tuple.types.map(describe);
        d = types.every(t => t === null) ? null : { kind: "tuple", types };
    } else if ("result" in kind) {
        const ok = kind.result.ok === null ? null : describe(kind.result.ok);
        const err = kind.result.err === null ? null : describe(kind.result.err);
        d = ok === null && err === null ? null : { kind: "result", ok, err };
    } else if ("future" in kind || "stream" in kind) {
        const payload = kind.future ?? kind.stream;
        if (payload !== null && describe(payload) !== null) {
            throw new Error(`unsupported: a future or stream of a type that needs converting (type ${type})`);
        }
    } else {
        throw new Error(`unsupported WIT type kind: ${JSON.stringify(kind)}`);
    }
    descriptors.set(type, d);
    return d;
}

function isOption(type) {
    const kind = resolve.types[type].kind;
    if (typeof kind === "object" && "type" in kind && typeof kind.type === "number") {
        return isOption(kind.type);
    }
    return typeof kind === "object" && "option" in kind;
}

// A top-level `result` is returned as its ok value and thrown as an error holding its err value, in both representations.
function describeResult(type) {
    if (typeof type === "number") {
        let t = type;
        while (typeof resolve.types[t].kind === "object" && typeof resolve.types[t].kind.type === "number") {
            t = resolve.types[t].kind.type;
        }
        const kind = resolve.types[t].kind;
        if (typeof kind === "object" && "result" in kind) {
            return {
                ret: kind.result.ok === null ? null : describe(kind.result.ok),
                err: kind.result.err === null ? null : describe(kind.result.err),
            };
        }
    }
    return { ret: type === null || type === undefined ? null : describe(type), err: null };
}

const methods = [];
const freestanding = [];
for (const func of Object.values(iface.functions)) {
    const kindName = typeof func.kind === "string" ? func.kind : Object.keys(func.kind)[0];
    const isMethod = kindName === "method" || kindName === "async-method";
    const params = (isMethod ? func.params.slice(1) : func.params).map(p => describe(p.type));
    const { ret, err } = describeResult(func.result);
    if (params.every(p => p === null) && ret === null && err === null) {
        continue;
    }
    const sig = { params, ret, err, async: kindName.startsWith("async") };
    const name = camel(func.name.replace(/^\[[^\]]+\]/, "").split(".").pop());
    if (kindName === "freestanding" || kindName === "async-freestanding") {
        freestanding.push([name, sig]);
    } else if (isMethod || kindName === "static" || kindName === "async-static") {
        const resource = pascal(resolve.types[Object.values(func.kind)[0]].name);
        methods.push([resource, isMethod ? "prototype" : null, name, sig]);
    } else {
        throw new Error(`unsupported: ${func.name} needs converting, but is a ${kindName}`);
    }
}

let out = `// Generated by generate-starling-shim.js. Do not edit.\n`;
out += `import * as sm from '${INTERFACE}';\n`;
out += `import { wrapMethod, wrapFunction } from '../starling-wit-shim.js';\n\n`;
out += `export * from '${INTERFACE}';\n\n`;
for (const [resource, proto, name, sig] of methods) {
    out += `wrapMethod(sm.${resource}${proto ? ".prototype" : ""}, ${JSON.stringify(name)}, ${JSON.stringify(sig)});\n`;
}
for (const [name, sig] of freestanding) {
    out += `export const ${name} = wrapFunction(sm.${name}, ${JSON.stringify(sig)});\n`;
}
fs.mkdirSync("./temp", { recursive: true });
fs.writeFileSync("./temp/starling-webgpu.js", out);
console.log(`starling-webgpu.js: wrapped ${methods.length} methods and ${freestanding.length} functions`);
