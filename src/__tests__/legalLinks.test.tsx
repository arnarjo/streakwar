import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import LegalScreen from '../screens/LegalScreen';

let mockDocument = 'privacy-policy.html';
jest.mock('expo-asset', () => ({ Asset: { fromModule: () => ({
  downloadAsync: async () => ({ localUri: mockDocument }),
}) } }));
jest.mock('expo-file-system', () => ({ File: class {
  async text() { return require('fs').readFileSync(require('path').join(__dirname, '../../docs', mockDocument), 'utf8'); }
} }));
jest.mock('../../docs/privacy-policy.html', () => 1);
jest.mock('../../docs/terms-of-service.html', () => 2);

it('opens the deletion email from the bundled policy and the privacy policy from the terms', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const push = jest.fn();
  const view = (document: 'privacy' | 'terms') => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 },
      insets: { top: 0, left: 0, bottom: 0, right: 0 } }}>
      <LegalScreen navigation={{ push } as never} route={{ params: { document } } as never} />
    </SafeAreaProvider>
  );
  try {
    const { rerender } = render(view('privacy'));
    fireEvent.press(await screen.findByText('request deletion by email'));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^mailto:.+\?subject=StreakWar%20account%20deletion/));
    mockDocument = 'terms-of-service.html';
    rerender(view('terms'));
    fireEvent.press(await screen.findByText('Privacy Policy'));
    expect(push).toHaveBeenCalledWith('Legal', { document: 'privacy' });
  } finally { open.mockRestore(); mockDocument = 'privacy-policy.html'; }
});
