import nextConfig from 'eslint-config-next';

/**
 * Flat ESLint config.
 *
 * `next lint` was removed in Next.js 16, so this replaces the old
 * `.eslintrc.json` (which used the legacy `extends: ["next/core-web-vitals",
 * "next/typescript"]` format that ESLint 9+ no longer reads by default).
 * `eslint-config-next`'s default export is already the flat-config
 * equivalent of that combined preset — see
 * node_modules/eslint-config-next/dist/index.js.
 *
 * Scope: the `lint` script in package.json invokes `eslint src`, so only
 * `src/**` is linted in CI/local runs. The ignores below are defense in
 * depth for editor integrations that lint whichever file is open
 * regardless of the npm script's CLI scoping.
 *
 * `settings.react.version` is pinned to the installed React version instead
 * of eslint-config-next's default `'detect'`. With ESLint 10, `'detect'`
 * makes eslint-plugin-react@7.37.5 call the removed `context.getFilename()`
 * API (see node_modules/eslint-config-next/node_modules/eslint-plugin-react/
 * lib/util/version.js `resolveBasedir`), crashing the entire lint run on any
 * component-aware rule. Pinning the version skips that dead code path
 * (`getReactVersionFromContext` only calls `detectReactVersion` when
 * `version === 'detect'`) without disabling any rules. Bump this string
 * when `react` is upgraded; remove the workaround entirely once an
 * eslint-plugin-react release supports ESLint 10's context API.
 * This block has no `files` filter, so it applies wherever nextConfig's own
 * "next" block already applies (`**\/*.{js,jsx,mjs,ts,tsx,mts,cts}`) — the
 * same broad set of files that register eslint-plugin-react's rules, which is
 * exactly what needs the crash workaround. `no-console`/`prefer-const` are
 * core ESLint rules (no plugin needed) so they're safe globally too.
 *
 * The `@typescript-eslint/*` rules are in a separate, `files`-scoped block
 * below: that plugin is registered only by nextConfig's "next/typescript"
 * sub-config (`**\/*.ts`, `**\/*.tsx`). Referencing `@typescript-eslint/*`
 * rules from an unscoped block would apply them to every file nextConfig's
 * "next" block matches too — including plain `.js`/`.mjs` config files
 * (jest.config.js, next.config.js, count-tokens.js, this very file) — where
 * the plugin was never registered, and ESLint hard-crashes with "could not
 * find plugin @typescript-eslint" rather than just skipping the rule.
 */
export default [
  ...nextConfig,
  {
    // Upstream eslint-config-next@16/ESLint 10 incompatibility crashes core
    // JS linting (scopeManager.addGlobals TypeError, reproduced with bare
    // nextConfig) — root JS files excluded until upstream fixes; repo
    // follow-up item.
    ignores: [
      '.next/**',
      'node_modules/**',
      'coverage/**',
      'docs-wip/**',
      '.superpowers/**',
      'jest.config.js',
      'next.config.js',
      'postcss.config.mjs',
      'count-tokens.js',
      'eslint.config.mjs',
    ],
  },
  {
    settings: {
      react: {
        version: '19.2.4',
      },
    },
    rules: {
      'prefer-const': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      // Leading underscore marks an intentionally-unused binding (destructure
      // exclusion, reserved-for-later param, discarded catch error) — an
      // established convention in this codebase (e.g. `_omit`, `_skipRAG`,
      // `_documentTokens`). Recognize it instead of forcing renames.
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        destructuredArrayIgnorePattern: '^_',
      }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
];
