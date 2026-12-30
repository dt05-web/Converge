import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const outdir=process.env.CONVERGE_G3_BUILD==='1'?'.dist-g3-order':process.env.CONVERGE_QUALITY_BUILD==='1'?'.dist-quality':process.env.CONVERGE_CLUSTER13_BUILD==='1'?'.dist-cluster13':process.env.CONVERGE_CLUSTER14_BUILD==='1'?'.dist-cluster14':process.env.CONVERGE_CLUSTER09_BUILD==='1'?'.dist-cluster09':process.env.CONVERGE_CLUSTER07_BUILD==='1'?'.dist-cluster07':process.env.CONVERGE_CLUSTER10_BUILD==='1'?'.dist-cluster10':process.env.CONVERGE_CLUSTER06_BUILD==='1'?'.dist-cluster06':process.env.CONVERGE_CLUSTER03_BUILD==='1'?'.dist-cluster03':'dist';
await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['src/index.ts','src/asset-maintenance-cli.ts','src/app.ts'],
  outdir,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  packages: 'external',
  alias: {
    '@converge/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
  },
  sourcemap: true,
  logLevel: 'info',
});
