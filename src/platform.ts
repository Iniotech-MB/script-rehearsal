import { Capacitor } from '@capacitor/core';

/** True inside the Android app (Capacitor), false in a browser. */
export const isNative = Capacitor.isNativePlatform();

/**
 * Saves a text file. In a browser it downloads; in the Android app (where WebView can't
 * download blobs) it writes to the app cache and opens the share sheet, so it can go to
 * Files, Drive or email.
 */
export async function saveTextFile(name: string, text: string, mime = 'application/json'): Promise<void> {
  if (!isNative) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return;
  }
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [uri] });
}
