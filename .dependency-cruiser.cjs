module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-unresolved-imports',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'client-does-not-import-server',
      severity: 'error',
      from: { path: '^apps/client/' },
      to: { path: '^apps/server/' },
    },
    {
      name: 'server-does-not-import-client',
      severity: 'error',
      from: { path: '^apps/server/' },
      to: { path: '^apps/client/' },
    },
    {
      name: 'shared-is-platform-independent',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: {
        path: '^(apps/|node_modules/(@capacitor/|@capacitor-community/|dexie/|react/|react-dom/))',
      },
    },
    {
      name: 'shared-does-not-import-node-builtins',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'production-does-not-import-dev-dependencies',
      severity: 'error',
      from: {
        path: '^(apps/(client|server)|packages/shared)/src/',
        pathNot: '\\.test\\.[cm]?[jt]sx?$',
      },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    combinedDependencies: true,
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['types', 'import', 'node', 'default'],
    },
  },
};
