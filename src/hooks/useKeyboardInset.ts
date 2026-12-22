import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

// Android only: how much an edge-to-edge screen must pad for the keyboard. On Android 11 the first keyboard
// of a session is reported before it is drawn, with no height, and React Native never sends the real one.
// shortcut: that keyboard gets an estimate (249 of 640 dp on a Nexus 5), use keyboard insets if it is ever too small.
const ESTIMATED_SHARE = 0.45;

export function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', ({ endCoordinates: { height } }) =>
      setInset(height > 0 ? height : Dimensions.get('window').height * ESTIMATED_SHARE));
    const hide = Keyboard.addListener('keyboardDidHide', () => setInset(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return inset;
}
