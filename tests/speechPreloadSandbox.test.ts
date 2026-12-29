import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { transformWithEsbuild } from 'vite';
it('keeps speech schema dependencies out of the sandboxed preload runtime',async()=>{
  const source=await readFile(resolve('src/preload/index.ts'),'utf8');
  const {code}=await transformWithEsbuild(source,'src/preload/index.ts',{format:'cjs',target:'es2022'});
  expect(code).not.toContain('require("../features/voice/shared/speechGeneration")');
  expect(code).toContain('require("../features/voice/shared/speechGenerationIpc")');
  const channels=await readFile(resolve('src/features/voice/shared/speechGenerationIpc.ts'),'utf8');
  const emitted=await transformWithEsbuild(channels,'speechGenerationIpc.ts',{format:'cjs',target:'es2022'});
  expect(emitted.code).not.toContain('require(');
});
