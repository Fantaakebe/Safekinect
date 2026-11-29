import { router } from 'expo-router';
import { View } from 'react-native';

import { Body, Button, Screen, Title } from '@/components/ui';

export default function Welcome() {
  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', gap: 12 }}>
        <Title>SafeKinect</Title>
        <Body muted>
          Find trusted babysitters and families near you. Every profile shows exactly which safety checks it has
          passed.
        </Body>
      </View>

      <View style={{ gap: 12 }}>
        <Body>I’m joining as…</Body>
        <Button label="A family looking for a sitter" onPress={() => router.push('/sign-up?role=family')} />
        <Button
          label="A sitter looking for families"
          variant="secondary"
          onPress={() => router.push('/sign-up?role=sitter')}
        />
        <Button label="I already have an account" variant="link" onPress={() => router.push('/sign-in')} />
      </View>
    </Screen>
  );
}
