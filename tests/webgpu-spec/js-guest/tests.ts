import { specs } from "./spec-list";
import { runSpecTests } from "./run-single-spec";
import type * as Guest from "starling:guest";
import type { SpecResult } from "starling:types/wasi-gfx:webgpu-cts/imports";
import { TestGroup, TestGroupBuilder } from "./cts/src/common/internal/test_group";
import { Fixture } from "./cts/src/common/framework/fixture";

export const ctsTests: typeof Guest.ctsTests = {
    listSpecs(): string[] {
        return Object.keys(specs);
    },

    async runSpecTests(specName: string): Promise<SpecResult> {
        try {
            const spec = (specs as Record<string, TestGroupBuilder<Fixture>>)[specName];
            if (!spec) {
                throw new Error(`Unknown spec: ${specName}`);
            }
            return await runSpecTests(spec as TestGroup<Fixture>);
        } catch (e) {
        if (e === undefined || e === null)
                throw "";
            throw (e as Error).toString();
        }
    },
};
