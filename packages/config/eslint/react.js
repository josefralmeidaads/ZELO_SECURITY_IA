// @ts-check
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

import base from './base.js'

/**
 * Base + as regras de React que o @rocketseat/eslint-config traz.
 *
 * jsx-a11y não é enfeite aqui: ui-referencia.md exige contraste AA e estado
 * que não dependa só de cor. Acessibilidade é requisito do painel.
 */
export default tseslint.config(...base, {
  files: ['**/*.{ts,tsx}'],
  extends: [
    // `configs.flat` é o namespace de flat config do plugin (v7). O
    // `configs['recommended-latest']` fora dele ainda é eslintrc e o ESLint 10 recusa.
    reactHooks.configs.flat['recommended-latest'],
    jsxA11y.flatConfigs.recommended,
  ],
  rules: {
    // React 19 com JSX transform novo — import de React é desnecessário.
    'react/react-in-jsx-scope': 'off',
    'react/prop-types': 'off',
  },
})
