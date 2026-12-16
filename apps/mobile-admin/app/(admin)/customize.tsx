import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  type FlatList,
  Pressable,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { buildPreviewUrl } from '@/components/customize/build-preview-url';
import {
  CustomizeChatPanel,
  type CustomizeMessage,
} from '@/components/customize/CustomizeChatPanel';
import { CustomizePreviewPane } from '@/components/customize/CustomizePreviewPane';
import { CustomizeViewModeToggle } from '@/components/customize/CustomizeViewModeToggle';
import { customizeStyles } from '@/components/customize/customize.styles';
import { DraftSelector } from '@/components/customize/DraftSelector';
import { HeadlineEditor } from '@/components/customize/HeadlineEditor';
import { templateHeadline } from '@/components/customize/mobile-draft';
import { PagePicker } from '@/components/customize/PagePicker';
import { StorefrontCanvas } from '@/components/customize/StorefrontCanvas';
import { TemplateDesign } from '@/components/customize/TemplateDesign';
import { ScreenSkeleton } from '@/components/ui/ScreenSkeleton';
import { useAuth } from '@/hooks/useAuth';
import { type BuilderConfig, useBuilderConfig } from '@/hooks/useBuilderConfig';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';

export default function CustomizeScreen() {
  if (process.env.EXPO_PUBLIC_MOBILE_DRAFT !== 'true')
    return <LegacyCustomizeScreen />;
  return <ConnectedCustomizeScreen />;
}
function ConnectedCustomizeScreen() {
  const { user } = useAuth();
  const { merchant } = useMerchant();
  if (!merchant?.id || !user) return <ActivityIndicator />;
  if (user.id !== merchant.user_id)
    return <LegacyCustomizeScreen unified key={merchant.id} />;
  return (
    <DraftSelector key={merchant.id} merchantId={merchant.id}>
      <LegacyCustomizeScreen unified />
    </DraftSelector>
  );
}
function LegacyCustomizeScreen({ unified = false }: { unified?: boolean }) {
  const [page, select] = useState('home');
  const [pages, remember] = useState(['home', 'about', 'contact']);
  return (
    <PageEditor
      key={page}
      unified={unified}
      page={page}
      pages={pages}
      change={(next) => {
        if (!pages.includes(next)) remember([...pages, next]);
        select(next);
      }}
    />
  );
}
function PageEditor({
  unified,
  page,
  pages,
  change,
}: {
  unified: boolean;
  page: string;
  pages: string[];
  change: (p: string) => void;
}) {
  const [designing, setDesigning] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const { colors, shadows } = useTheme();
  const { storeUrl, merchant } = useMerchant();
  const [rewriting, setRewriting] = useState('');
  const router = useRouter();
  const flatListRef = useRef<FlatList<CustomizeMessage> | null>(null);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const [inputText, setInputText] = useState('');
  const [viewMode, setViewMode] = useState<'chat' | 'preview'>('chat');
  const [previewKey, setPreviewKey] = useState(0);

  const {
    config,
    configData,
    editLocalDraft,
    configError,
    hasUnsavedChanges,
    isLoadingConfig,
    isProcessingAI,
    isPublishing,
    isSavingDraft,
    messages,
    publish,
    saveDraft,
    sendMessage,
  } = useBuilderConfig(page);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (messages.length === 0) {
      return;
    }

    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }

    scrollTimeoutRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        flatListRef.current?.scrollToEnd({ animated: true });
      }
      scrollTimeoutRef.current = null;
    }, 100);

    return () => {
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
        scrollTimeoutRef.current = null;
      }
    };
  }, [messages.length]);

  // Bump the preview cache-buster whenever the config identity changes.
  // Adjusted during render (instead of in an effect) so the refreshed preview
  // URL lands in the same commit as the new config.
  const [prevConfig, setPrevConfig] = useState<BuilderConfig | null>(null);

  if (config !== prevConfig) {
    setPrevConfig(config);
    if (config) {
      setPreviewKey((currentKey) => currentKey + 1);
    }
  }

  const hero = unified && configData?.canEdit ? templateHeadline(config) : null;
  const handleSend = async () => {
    const prompt = inputText.trim();
    if (!prompt || isProcessingAI) {
      return;
    }

    setInputText('');

    try {
      await sendMessage(prompt);
    } catch (error) {
      console.error('AI request failed:', error);
    }
  };

  const handleSaveDraft = () => {
    saveDraft(undefined, {
      onError: (error) => {
        Alert.alert('Error', error.message || 'Failed to save draft');
      },
      onSuccess: () => {
        Alert.alert('Saved', 'Your changes have been saved as a draft.');
      },
    });
  };

  const handlePublish = () => {
    if (page !== 'home') return;
    Alert.alert(
      'Publish Changes',
      'This will make your changes live on your storefront. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Publish',
          onPress: () => {
            publish(undefined, {
              onError: (error) => {
                Alert.alert('Error', error.message || 'Failed to publish');
              },
              onSuccess: () => {
                Alert.alert('Published!', 'Your storefront has been updated.', [
                  { text: 'OK', onPress: () => router.back() },
                ]);
              },
            });
          },
        },
      ]
    );
  };

  const previewUrl = buildPreviewUrl(storeUrl, previewKey);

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

  if (designing && merchant?.id && config && configData?.canEdit)
    return (
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colors.background }}
        edges={['bottom']}
      >
        <Stack.Screen
          options={{ title: 'AI Copilot', headerRight: () => null }}
        />
        <TemplateDesign
          merchantId={merchant.id}
          config={config}
          close={() => setDesigning(false)}
          apply={(next) => {
            editLocalDraft(next);
            setDesigning(false);
          }}
        />
      </SafeAreaView>
    );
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

      {unified &&
        viewMode === 'chat' &&
        !isSavingDraft &&
        !isProcessingAI &&
        !isPublishing &&
        editing === null && (
          <PagePicker
            pages={pages}
            active={page}
            select={(next) => {
              if (next === page) return;
              if (!hasUnsavedChanges) change(next);
              else
                Alert.alert(
                  'Discard unsaved edits?',
                  'Save your draft first to keep these changes.',
                  [
                    { text: 'Stay', style: 'cancel' },
                    {
                      text: 'Discard',
                      style: 'destructive',
                      onPress: () => change(next),
                    },
                  ]
                );
            }}
          />
        )}
      <CustomizeViewModeToggle
        colors={colors}
        onChange={(mode) => {
          if (editing === null) setViewMode(mode);
        }}
        value={viewMode}
      />

      {unified &&
      configData?.canEdit &&
      config &&
      editing === null &&
      viewMode === 'chat' &&
      !isProcessingAI &&
      !isSavingDraft &&
      !isPublishing ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setDesigning(true)}
          style={{ padding: 16 }}
        >
          <Text style={{ color: colors.primary, fontWeight: '700' }}>
            Design storefront
          </Text>
        </Pressable>
      ) : null}
      {viewMode === 'chat' &&
        merchant?.id &&
        hero &&
        !isProcessingAI &&
        !isSavingDraft &&
        !isPublishing &&
        (editing === null ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setEditing(hero.title)}
            style={{ padding: 16 }}
          >
            <Text style={{ color: colors.primary }}>
              {page === 'home'
                ? 'Edit homepage headline'
                : 'Edit page headline'}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.text }}>
              {hero.title}
            </Text>
          </Pressable>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <HeadlineEditor
              merchantId={merchant.id}
              title={editing}
              onChange={setEditing}
              busy={!!rewriting}
              setBusy={setRewriting}
            />
            {rewriting ? (
              <Text style={{ color: colors.text }}>{rewriting}</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={!!rewriting}
              onPress={() => {
                try {
                  editLocalDraft(hero.replace(editing));
                  setEditing(null);
                } catch {
                  Alert.alert('Enter a plain text headline.');
                }
              }}
            >
              <Text style={{ color: colors.primary }}>Apply to draft</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!!rewriting}
              onPress={() => setEditing(null)}
            >
              <Text style={{ color: colors.text }}>Cancel</Text>
            </Pressable>
          </View>
        ))}
      {viewMode === 'chat' && editing === null ? (
        <CustomizeChatPanel
          colors={colors}
          flatListRef={flatListRef}
          inputText={inputText}
          isProcessingAI={isProcessingAI}
          messages={messages}
          onInputTextChange={setInputText}
          onSend={handleSend}
          onSuggestionSelect={setInputText}
          shadowStyle={shadows.md}
        />
      ) : viewMode === 'preview' && unified && config && merchant?.slug ? (
        <StorefrontCanvas
          key={previewKey}
          config={config}
          id={merchant.id}
          slug={merchant.slug}
        />
      ) : viewMode === 'preview' ? (
        <CustomizePreviewPane
          colors={colors}
          previewKey={previewKey}
          previewUrl={previewUrl}
        />
      ) : null}
    </SafeAreaView>
  );
}
