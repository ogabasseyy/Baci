import { Stack, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, type FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { buildPreviewUrl } from '@/components/customize/build-preview-url';
import {
  CustomizeChatPanel,
  type CustomizeMessage,
} from '@/components/customize/CustomizeChatPanel';
import { CustomizePreviewPane } from '@/components/customize/CustomizePreviewPane';
import { CustomizeViewModeToggle } from '@/components/customize/CustomizeViewModeToggle';
import { customizeStyles } from '@/components/customize/customize.styles';
import { templateHeadline } from '@/components/customize/mobile-draft';
import { PagePicker } from '@/components/customize/PagePicker';
import { StorefrontCanvas } from '@/components/customize/StorefrontCanvas';
import { TemplateDesign } from '@/components/customize/TemplateDesign';
import { type BuilderConfig, useBuilderConfig } from '@/hooks/useBuilderConfig';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';
import { TemplateControls } from './TemplateControls';
import { TemplateHeader } from './TemplateHeader';
import { TemplateStatus } from './TemplateStatus';
export function PageEditor({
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

  if (isLoadingConfig || configError)
    return (
      <TemplateStatus
        configError={configError}
        isLoadingConfig={isLoadingConfig}
      />
    );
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
      <TemplateHeader
        editing={editing}
        page={page}
        hasUnsavedChanges={!!hasUnsavedChanges}
        isSavingDraft={isSavingDraft}
        isPublishing={isPublishing}
        config={config}
        handleSaveDraft={handleSaveDraft}
        handlePublish={handlePublish}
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

      <TemplateControls
        unified={unified}
        config={config}
        canEdit={configData?.canEdit}
        editing={editing}
        setEditing={setEditing}
        viewMode={viewMode}
        busy={isProcessingAI || isSavingDraft || isPublishing}
        setDesigning={setDesigning}
        merchantId={merchant?.id}
        hero={hero}
        page={page}
        editLocalDraft={editLocalDraft}
      />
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
