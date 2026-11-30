import type { ComponentProps } from 'react';
import { Text as RNText, TextInput as RNTextInput, StyleSheet } from 'react-native';

import { fontFor } from '@/theme';

/**
 * Use these instead of React Native's Text and TextInput: they apply the app's fonts from the theme
 * (DM Sans in the style's weight, or the heading font when a style asks for it).
 */
export function Text({ style, ...props }: ComponentProps<typeof RNText>) {
  return <RNText {...props} style={[style, fontFor(StyleSheet.flatten(style))]} />;
}

/** `ref` passes straight through (a regular prop in React 19). */
export function TextInput({ style, ...props }: ComponentProps<typeof RNTextInput>) {
  return <RNTextInput {...props} style={[style, fontFor(StyleSheet.flatten(style))]} />;
}
