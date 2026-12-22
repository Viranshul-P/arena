import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

const nondeterministic = 'Match code must be deterministic. Use randInt() from @arena/engine and the turn number.'

export default tseslint.config(
  { ignores: ['**/dist', '**/.wrangler', '**/node_modules', 'my-bots', '**/test-results', '**/playwright-report'] },
  ...tseslint.configs.recommended,
  {
    // Nothing in this repo may run a string as host code. Bots only ever run inside QuickJS.
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'error',
      'no-restricted-imports': ['error', { paths: ['vm', 'node:vm'] }],
    },
  },
  {
    files: ['games/*/src/**/*.ts', 'packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: nondeterministic }],
      'no-restricted-globals': ['error', ...['Date', 'performance'].map((name) => ({ name, message: nondeterministic }))],
    },
  },
  { files: ['apps/web/**/*.tsx', 'apps/web/**/*.ts'], ...reactHooks.configs.flat.recommended },
  // House bots are plain scripts whose act() is called by the sandbox.
  { files: ['games/*/bots/*.js'], rules: { '@typescript-eslint/no-unused-vars': 'off' } },
)
