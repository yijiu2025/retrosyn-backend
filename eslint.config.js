import js from '@eslint/js';
import globals from 'globals';
import prettierConfig from 'eslint-config-prettier';
import prettierPlugin from 'eslint-plugin-prettier';

export default [
  js.configs.recommended,

  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        db: 'readonly'
      }
    },
    plugins: {
      prettier: prettierPlugin
    },
    rules: {
      'no-unused-vars': [
        'warn',
        {
          vars: 'all',
          args: 'none',
          ignoreRestSiblings: true
        }
      ],
      'no-undef': 'error',
      'no-console': 'off',
      camelcase: 'off',
      'no-unused-expressions': 'off',
      'prettier/prettier': [
        'warn',
        {
          printWidth: 120,
          semi: true,
          singleQuote: true,
          arrowParens: 'avoid',
          endOfLine: 'lf',
          trailingComma: 'none'
        }
      ]
    }
  },

  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.node,
        fetch: 'readonly'
      }
    }
  },

  {
    files: ['index.js', 'src/**/*.js', 'migrations/**/*.js', 'scripts/**/*.js', '*.mjs'],
    rules: {
      'no-console': 'error'
    }
  },

  {
    files: ['src/framework/support/log/**/*.js'],
    rules: {
      'no-console': 'off'
    }
  },

  {
    files: ['src/**/*.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportNamedDeclaration > FunctionDeclaration',
          message: '导出须放在文件末尾：去掉定义处的 `export`，改为在文件末尾统一 `export { name };`'
        },
        {
          selector: 'ExportNamedDeclaration > ClassDeclaration',
          message: '导出须放在文件末尾：去掉定义处的 `export`，改为在文件末尾统一 `export { Name };`'
        },
        {
          selector: 'ExportNamedDeclaration > VariableDeclaration',
          message: '导出须放在文件末尾：去掉定义处的 `export`，改为在文件末尾统一 `export { name };`'
        },
        {
          selector: 'ExportDefaultDeclaration:not(:has(> Identifier))',
          message: '默认导出须放在文件末尾：先把值命名（`const x = ...`）或把函数具名化，再在末尾 `export default x;`'
        }
      ]
    }
  },

  prettierConfig
];
