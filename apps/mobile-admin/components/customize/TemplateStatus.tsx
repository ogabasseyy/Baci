import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { customizeStyles } from '@/components/customize/customize.styles';
import { ScreenSkeleton } from '@/components/ui/ScreenSkeleton';
import { useTheme } from '@/hooks/useTheme';
export function TemplateStatus({
  configError,
  isLoadingConfig,
}: {
  configError: { message: string } | null;
  isLoadingConfig: boolean;
}) {
  const { colors } = useTheme();
  if (isLoadingConfig) {
    return (
      <SafeAreaView
        edges={['bottom']}
        style={[
          customizeStyles.container,
          { backgroundColor: colors.background },
        ]}
      >
        <Stack.Screen
          options={{
            title: 'AI Copilot',
            headerStyle: { backgroundColor: colors.background },
            headerTintColor: colors.text,
          }}
        />
        <ScreenSkeleton cards={3} variant="settings" />
      </SafeAreaView>
    );
  }

  if (configError) {
    return (
      <SafeAreaView
        edges={['bottom']}
        style={[
          customizeStyles.container,
          { backgroundColor: colors.background },
        ]}
      >
        <Stack.Screen
          options={{
            title: 'AI Copilot',
            headerStyle: { backgroundColor: colors.background },
            headerTintColor: colors.text,
          }}
        />
        <View style={customizeStyles.errorContainer}>
          <Ionicons name="cloud-offline" size={48} color={colors.textMuted} />
          <Text style={[customizeStyles.errorText, { color: colors.text }]}>
            Failed to load configuration
          </Text>
          <Text
            style={[
              customizeStyles.errorSubtext,
              { color: colors.textSecondary },
            ]}
          >
            {configError.message}
          </Text>
        </View>
      </SafeAreaView>
    );
  }
  return null;
}
