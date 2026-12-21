import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

// Android only. KeyboardAvoidingView measures the keyboard from a screen position that Android 11 can
// report before it moves for the first keyboard of a session, so it shrinks nothing. The keyboard's own
// height is right from the start, and an edge-to-edge window never resizes for the keyboard.
export function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', e => setInset(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setInset(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return inset;
}
