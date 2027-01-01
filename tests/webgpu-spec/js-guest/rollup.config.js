import path from 'path';
import typescript from '@rollup/plugin-typescript';
import nodeResolve from '@rollup/plugin-node-resolve';

const WEBGPU = 'wasi:webgpu/webgpu@0.3.0-rc.2';
const SHIM = path.resolve('temp/starling-webgpu.js');

// js-webgpu's import of `wasi:webgpu/webgpu` gets the shim `generate-starling-shim.js` writes, and only the shim itself gets StarlingMonkey's module.
function starlingWebgpuShim() {
    return {
        name: 'starling-webgpu-shim',
        resolveId(source, importer) {
            if (source !== WEBGPU) {
                return null;
            }
            return importer === SHIM ? { id: WEBGPU, external: true } : SHIM;
        },
    };
}

export default function() {
    return {
        input: `./tests.ts`,
        output: {
            file: `temp/tests.js`,
            format: 'esm'
        },
        plugins: [
            starlingWebgpuShim(),
            nodeResolve(),
            typescript(),
        ]
    };
};
