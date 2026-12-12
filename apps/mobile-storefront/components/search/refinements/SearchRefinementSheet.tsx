import type { ReactNode, RefObject } from 'react';
import type { ScrollViewInstance } from 'react-native';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppKeyboardContainer from '@/components/ui/AppKeyboardContainer';
import type Colors from '@/constants/Colors';
import { styles } from './search-refinement-styles';

interface SearchRefinementSheetProps {
  panel: 'filters' | 'sort' | null;
  colors: (typeof Colors)['light'];
  error: string | null;
  scrollRef: RefObject<ScrollViewInstance | null>;
  children: ReactNode;
  onClose: () => void;
  onShow: () => void;
  onClear: () => void;
  onApply: () => void;
}

export function SearchRefinementSheet({
  panel,
  colors,
  error,
  scrollRef,
  children,
  onClose,
  onShow,
  onClear,
  onApply,
}: SearchRefinementSheetProps) {
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const maxHeight = height * 0.72;
  const isSort = panel === 'sort';
  const closeLabel = isSort ? 'Close sort' : 'Close filters';
  const labelStyle = { color: colors.text };
  return (
    <Modal
      visible={panel !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      onShow={onShow}
      accessibilityViewIsModal
    >
      <View style={styles.overlay}>
        <AppKeyboardContainer style={styles.keyboard}>
          <View
            testID="search-refinement-panel"
            style={[
              styles.panel,
              {
                backgroundColor: colors.card,
                paddingTop: 12,
                paddingBottom: bottom + 12,
                maxHeight,
                height: panel === 'filters' ? maxHeight : undefined,
              },
            ]}
            accessibilityViewIsModal
          >
            <View style={styles.panelHeader}>
              <Text
                accessibilityRole="header"
                style={[styles.heading, labelStyle]}
              >
                {isSort ? 'Sort results' : 'Filters'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                onPress={onClose}
                style={[
                  styles.choice,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <Text style={labelStyle}>{closeLabel}</Text>
              </Pressable>
            </View>
            <ScrollView
              ref={scrollRef}
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.section}
            >
              {children}
            </ScrollView>
            {panel === 'filters' && (
              <View style={[styles.footer, { borderColor: colors.border }]}>
                {error && (
                  <Text accessibilityRole="alert" style={labelStyle}>
                    {error}
                  </Text>
                )}
                <View style={styles.footerActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Clear"
                    style={styles.footerAction}
                    onPress={onClear}
                  >
                    <Text
                      style={[
                        styles.footerLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Clear
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Apply filters"
                    onPress={onApply}
                    style={[
                      styles.footerAction,
                      styles.footerPrimary,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.footerLabel,
                        { color: colors.primaryForeground },
                      ]}
                    >
                      Apply filters
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        </AppKeyboardContainer>
      </View>
    </Modal>
  );
}
