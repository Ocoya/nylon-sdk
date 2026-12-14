// A plain object, so the build needs nothing from tsup at config time.
export default [
  {
    entry: {index: 'src/index.ts'},
    format: ['esm', 'cjs'],
    dts: true,
    target: 'node18',
    clean: true,
    sourcemap: false,
  },
  {
    entry: {cli: 'src/cli.ts'},
    format: ['esm'],
    target: 'node18',
    clean: false,
  },
]
