const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  { ignores: ['dist/*', '.expo/*', 'ios/*', 'android/*'] },
  // TypeScript vérifie déjà les noms importés, et mieux que cette règle.
  { rules: { 'import/namespace': 'off' } },
  // Les fonctions du serveur tournent sous Deno, qui lit les adresses « npm: ».
  { files: ['supabase/functions/**'], rules: { 'import/no-unresolved': 'off' } },
]);
