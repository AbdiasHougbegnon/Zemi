import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

const WIDTH = 1400;

/** Réduit la photo. Le nouveau fichier perd aussi la position GPS que l'appareil y avait inscrite. */
async function shrink(asset: ImagePicker.ImagePickerAsset): Promise<string> {
  const context = ImageManipulator.manipulate(asset.uri);
  if (asset.width > WIDTH) context.resize({ width: WIDTH });
  const image = await context.renderAsync();
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 })).uri;
}

/** Renvoie les photos prêtes à envoyer, ou null si l'accès à l'appareil photo est refusé. */
export async function pickPhotos(from: 'camera' | 'library', max: number): Promise<string[] | null> {
  if (from === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return null;
  }
  const result = from === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: max > 1, selectionLimit: max });
  if (result.canceled) return [];
  return Promise.all(result.assets.slice(0, max).map(shrink));
}
