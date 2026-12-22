import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

// Android only: how much an edge-to-edge screen must pad for the keyboard. React Native before 0.86 sends
// keyboardDidShow once, when the keyboard turns visible, and not again when its height changes. On Android 11
// the first keyboard of a session left the form unpadded, so its height is taken to be 0 or less at that moment.
// shortcut: such a keyboard gets an estimate (a Nexus 5 needs 249 of 640 dp), and so may a floating one, which
// needs none. Remove the estimate on React Native 0.86, which sends the real height.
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
