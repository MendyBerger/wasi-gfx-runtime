// Converts WIT values between jco's JS representation, which js-webgpu uses, and StarlingMonkey's.
// `generate-starling-shim.js` describes each type that differs, and calls `wrapMethod` and `wrapFunction` for the functions that use one.

const enumIndexes = new WeakMap();

function toStarling(d, v) {
    if (d === null) {
        return v;
    }
    switch (d.kind) {
        case "enum": {
            let indexes = enumIndexes.get(d);
            if (indexes === undefined) {
                indexes = new Map(d.cases.map((c, i) => [c, i]));
                enumIndexes.set(d, indexes);
            }
            const index = indexes.get(v);
            if (index === undefined) {
                throw new TypeError(`'${v}' is not one of ${d.cases.map(c => `'${c}'`).join(", ")}`);
            }
            return index;
        }
        case "flags": {
            let bits = 0;
            d.flags.forEach((flag, i) => {
                if (v[flag]) {
                    bits |= 1 << i;
                }
            });
            return bits;
        }
        case "variant": {
            const c = d.cases.find(([jco]) => jco === v.tag);
            if (c === undefined) {
                throw new TypeError(`'${v.tag}' is not a case of the variant`);
            }
            return c[2] === null ? { tag: c[1], val: v.val } : { tag: c[1], val: toStarling(c[2], v.val) };
        }
        case "option":
            if (v === undefined || v === null) {
                return undefined;
            }
            if (d.nested) {
                // jco represents the outer `some` of a nested option as `{ tag: 'some', val }`, StarlingMonkey as `{ val }`.
                return v.tag === "none" ? undefined : { val: toStarling(d.inner, v.val) };
            }
            return toStarling(d.inner, v);
        case "record": {
            const out = { ...v };
            for (const [field, fd] of d.fields) {
                if (field in out) {
                    out[field] = toStarling(fd, out[field]);
                }
            }
            return out;
        }
        case "list":
            return Array.from(v, x => toStarling(d.inner, x));
        case "tuple":
            return d.types.map((t, i) => toStarling(t, v[i]));
        case "result":
            return v.tag === "ok" ? { tag: "ok", val: toStarling(d.ok, v.val) } : { tag: "err", val: toStarling(d.err, v.val) };
    }
    throw new Error(`unknown descriptor kind ${d.kind}`);
}

function fromStarling(d, v) {
    if (d === null) {
        return v;
    }
    switch (d.kind) {
        case "enum":
            return d.cases[v];
        case "flags": {
            const out = {};
            d.flags.forEach((flag, i) => {
                out[flag] = (v & (1 << i)) !== 0;
            });
            return out;
        }
        case "variant": {
            const c = d.cases.find(([, sm]) => sm === v.tag);
            return c[2] === null ? { tag: c[0], val: v.val } : { tag: c[0], val: fromStarling(c[2], v.val) };
        }
        case "option":
            if (v === undefined || v === null) {
                return undefined;
            }
            return d.nested ? { tag: "some", val: fromStarling(d.inner, v.val) } : fromStarling(d.inner, v);
        case "record": {
            const out = { ...v };
            for (const [field, fd] of d.fields) {
                if (field in out) {
                    out[field] = fromStarling(fd, out[field]);
                }
            }
            return out;
        }
        case "list":
            return Array.from(v, x => fromStarling(d.inner, x));
        case "tuple":
            return d.types.map((t, i) => fromStarling(t, v[i]));
        case "result":
            return v.tag === "ok" ? { tag: "ok", val: fromStarling(d.ok, v.val) } : { tag: "err", val: fromStarling(d.err, v.val) };
    }
    throw new Error(`unknown descriptor kind ${d.kind}`);
}

function convertError(sig, e) {
    if (sig.err === null || e === null || typeof e !== "object" || !("payload" in e)) {
        return e;
    }
    const error = new Error(e.message);
    error.payload = fromStarling(sig.err, e.payload);
    return error;
}

function wrap(original, sig) {
    function convertArgs(args) {
        return sig.params.map((d, i) => toStarling(d, args[i]));
    }
    if (sig.async) {
        return async function (...args) {
            let result;
            try {
                result = await original.apply(this, convertArgs(args));
            } catch (e) {
                throw convertError(sig, e);
            }
            return fromStarling(sig.ret, result);
        };
    }
    return function (...args) {
        let result;
        try {
            result = original.apply(this, convertArgs(args));
        } catch (e) {
            throw convertError(sig, e);
        }
        return fromStarling(sig.ret, result);
    };
}

export function wrapMethod(target, name, sig) {
    const original = target[name];
    if (typeof original !== "function") {
        throw new Error(`StarlingMonkey's wasi:webgpu has no ${name} to wrap`);
    }
    Object.defineProperty(target, name, { value: wrap(original, sig), writable: true, configurable: true });
}

export function wrapFunction(original, sig) {
    return wrap(original, sig);
}
