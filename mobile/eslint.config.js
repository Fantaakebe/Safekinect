// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Text and TextInput from '@/components/Text' apply the app's fonts; React Native's own would show the system font.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/Text.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-native',
              importNames: ['Text', 'TextInput'],
              message: "Use Text / TextInput from '@/components/Text' so the app's fonts apply.",
            },
          ],
        },
      ],
    },
  },
]);
