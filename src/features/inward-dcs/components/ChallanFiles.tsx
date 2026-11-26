import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { apiUpload } from '@/api/client';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import type { IdcAttachment } from '../api';

/** The most a file may be (the web's BILL_ATTACHMENT limit). */
const MAX_MB = 25;

/**
 * "Customer's challans" on the Inward DC form (the web's FileDropZone): photos of the challans that came with the
 * material, taken with the camera or picked from the gallery, uploaded straight away like on the web; several allowed.
 */
export function ChallanFiles({ files, onChange }: { files: IdcAttachment[]; onChange: (files: IdcAttachment[]) => void }) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const [uploading, setUploading] = useState(false);

  const upload = async (assets: ImagePicker.ImagePickerAsset[]) => {
    setUploading(true);
    const added: IdcAttachment[] = [];
    try {
      for (const asset of assets) {
        if (asset.fileSize && asset.fileSize > MAX_MB * 1024 * 1024) {
          Alert.alert('Too large', `${asset.fileName ?? 'This file'}: larger than ${MAX_MB} MB.`);
          continue;
        }
        const mimeType = asset.mimeType || 'image/jpeg';
        const name = asset.fileName || `challan-${Date.now()}.${mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'}`;
        const up = await apiUpload({ uri: asset.uri, name, mimeType });
        added.push({ url: up.url || up.path, fileName: up.originalName || name, size: up.size ?? asset.fileSize ?? null });
      }
    } catch (e) {
      Alert.alert('Could not upload', e instanceof Error ? e.message : 'The file could not be uploaded.');
    } finally {
      if (added.length) onChange([...files, ...added]);
      setUploading(false);
    }
  };

  const fromCamera = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return Alert.alert('Camera', 'Allow the camera in your phone settings to photograph a challan.');
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (!result.canceled) await upload(result.assets);
  };
  const fromGallery = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return Alert.alert('Photos', 'Allow photos in your phone settings to attach a challan.');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsMultipleSelection: true });
    if (!result.canceled) await upload(result.assets);
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={styles.label}>Customer's challans</Text>
      {files.map((f) => (
        <View key={f.url} style={styles.file}>
          <Ionicons name="document-attach-outline" size={20} color={colors.muted} />
          <Text style={styles.name} numberOfLines={1}>{f.fileName}</Text>
          <Pressable onPress={() => onChange(files.filter((x) => x.url !== f.url))} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${f.fileName}`} style={styles.remove}>
            <Ionicons name="close-circle" size={22} color={colors.muted} />
          </Pressable>
        </View>
      ))}
      {uploading ? <ActivityIndicator color={colors.brandText} /> : null}
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Button title="Take photo" tone="secondary" style={{ flex: 1 }} onPress={() => void fromCamera()} disabled={uploading} />
        <Button title="From gallery" tone="secondary" style={{ flex: 1 }} onPress={() => void fromGallery()} disabled={uploading} />
      </View>
    </View>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    label: { ...type.subhead, fontWeight: '600', color: c.ink },
    file: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface },
    name: { ...type.subhead, color: c.ink, flex: 1 },
    remove: { minHeight: 44, minWidth: 32, alignItems: 'center', justifyContent: 'center' },
  });
