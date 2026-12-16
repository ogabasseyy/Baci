import { Stack } from 'expo-router';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { customizeStyles } from '@/components/customize/customize.styles';
import type { BuilderConfig } from '@/hooks/useBuilderConfig';
import { useTheme } from '@/hooks/useTheme';
export function TemplateHeader({
  editing,
  page,
  hasUnsavedChanges,
  isSavingDraft,
  isPublishing,
  config,
  handleSaveDraft,
  handlePublish,
}: {
  editing: string | null;
  page: string;
  hasUnsavedChanges: boolean;
  isSavingDraft: boolean;
  isPublishing: boolean;
  config: BuilderConfig | null;
  handleSaveDraft: () => void;
  handlePublish: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Stack.Screen
      options={{
        title: 'AI Copilot',
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerRight: () =>
          editing !== null ? null : (
            <View style={customizeStyles.headerActions}>
              {hasUnsavedChanges ? (
                <Pressable
                  disabled={isSavingDraft}
                  onPress={handleSaveDraft}
                  style={customizeStyles.headerButton}
                >
                  {isSavingDraft ? (
                    <ActivityIndicator
                      size="small"
                      color={colors.textSecondary}
                    />
                  ) : (
                    <Text
                      style={[
                        customizeStyles.headerButtonText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Save
                    </Text>
                  )}
                </Pressable>
              ) : null}
              {page !== 'home' ? (
                <Text style={{ color: colors.text }}>Draft only</Text>
              ) : (
                <Pressable
                  disabled={isPublishing || !config}
                  onPress={handlePublish}
                  style={[
                    customizeStyles.publishButton,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  {isPublishing ? (
                    <ActivityIndicator
                      size="small"
                      color={colors.textOnPrimary}
                    />
                  ) : (
                    <Text
                      style={[
                        customizeStyles.publishButtonText,
                        { color: colors.textOnPrimary },
                      ]}
                    >
                      Publish
                    </Text>
                  )}
                </Pressable>
              )}
            </View>
          ),
      }}
    />
  );
}
