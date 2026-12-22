import * as SecureStore from 'expo-secure-store';

// Le trousseau du téléphone peut refuser une valeur de plus de 2 048 octets, or une session
// est plus longue : on la range en morceaux, et le nombre de morceaux sous la clé principale.
const SIZE = 1500;
const part = (key: string, i: number) => `${key}.${i}`;
const count = async (key: string) => Number((await SecureStore.getItemAsync(key)) ?? 0);

export const sessionStorage = {
  async getItem(key: string): Promise<string | null> {
    const parts = await Promise.all(Array.from({ length: await count(key) }, (_, i) => SecureStore.getItemAsync(part(key, i))));
    const value = parts.join('');
    try {
      JSON.parse(value);
      return value;
    } catch {
      return null; // absente, ou écriture interrompue : il faudra se reconnecter
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    const before = await count(key);
    const total = Math.ceil(value.length / SIZE);
    for (let i = 0; i < total; i++) await SecureStore.setItemAsync(part(key, i), value.slice(i * SIZE, (i + 1) * SIZE));
    await SecureStore.setItemAsync(key, String(total));
    for (let i = total; i < before; i++) await SecureStore.deleteItemAsync(part(key, i));
  },
  async removeItem(key: string): Promise<void> {
    const before = await count(key);
    await SecureStore.deleteItemAsync(key);
    for (let i = 0; i < before; i++) await SecureStore.deleteItemAsync(part(key, i));
  },
};
