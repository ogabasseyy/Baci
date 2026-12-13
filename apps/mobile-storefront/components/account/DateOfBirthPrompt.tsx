import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { OxygenBirthCalendarSheet } from '@/components/oxygen-checkout/OxygenBirthCalendarSheet';
import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';
import { useTheme } from '@/hooks/useTheme';
import { getDateOfBirthValidationError } from '@/schemas/date-of-birth';
import { useAuthStore } from '@/stores/auth-store';
import { styles } from './DateOfBirthPrompt.styles';

interface DateOfBirthPromptProps {
  initialValue?: string;
  onSuccess?: (dateOfBirth: string) => void;
  submitLabel?: string;
}

/**
 * Collects a shopper's date of birth (native date picker, ISO `YYYY-MM-DD`) and
 * writes it via the authoritative `set_customer_date_of_birth` RPC. Mirrors
 * UsernamePrompt: client-side validation is UX-only; the RPC re-validates and
 * the server age gate owns the 18+ decision.
 */
export function DateOfBirthPrompt({
  initialValue = '',
  onSuccess,
  submitLabel = 'Save date of birth',
}: DateOfBirthPromptProps) {
  const { colors } = useTheme();
  const setDateOfBirth = useAuthStore((state) => state.setDateOfBirth);

  const [value, setValue] = useState(initialValue);
  const [lastInitialValue, setLastInitialValue] = useState(initialValue);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Sync local input state when the parent supplies a new `initialValue` after
  // mount (e.g. a returning shopper whose customer row hydrates after this
  // prompt first rendered). React's "adjust state during render" pattern avoids
  // an extra render pass and stays React Compiler friendly.
  if (initialValue !== lastInitialValue) {
    setLastInitialValue(initialValue);
    setValue(initialValue);
    setSubmitError(null);
  }

  const validationError =
    value.length > 0 ? getDateOfBirthValidationError(value) : null;
  const isSubmitDisabled =
    isSubmitting || value.length === 0 || validationError !== null;
  const errorMessage = submitError ?? validationError;

  const handleChangeText = (text: string) => {
    setValue(text);
    if (submitError) setSubmitError(null);
  };

  // Promise chain instead of try/finally: a `finally` clause in the component
  // body makes React Compiler bail out of memoizing this component.
  const handleSubmit = () => {
    if (isSubmitDisabled) return undefined;

    setIsSubmitting(true);
    setSubmitError(null);
    return setDateOfBirth(value)
      .then((result) => {
        if (result.success) {
          onSuccess?.(result.dateOfBirth ?? value);
        } else {
          setSubmitError(result.error || 'Could not save date of birth');
        }
      })
      .catch(() => {
        setSubmitError('Something went wrong. Please try again.');
      })
      .finally(() => {
        setIsSubmitting(false);
      });
  };

  const formattedDisplay =
    value.length > 0 ? formatDateTimeDisplay(value, 'date') : '—';
  const displayLabel =
    formattedDisplay !== '—'
      ? formattedDisplay
      : value || 'Select your date of birth';

  return (
    <View style={styles.container}>
      <View style={styles.fieldGroup}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          Date of birth
        </Text>
        <Pressable
          accessibilityLabel="Date of birth"
          accessibilityRole="button"
          accessibilityState={{
            disabled: isSubmitting,
            expanded: isPickerOpen,
          }}
          disabled={isSubmitting}
          onPress={() => setIsPickerOpen(true)}
          style={[
            styles.field,
            { backgroundColor: colors.muted },
            { borderColor: errorMessage ? colors.error : colors.border },
          ]}
        >
          <Text
            style={[
              styles.fieldText,
              { color: value ? colors.text : colors.placeholder },
            ]}
          >
            {displayLabel}
          </Text>
          <Ionicons name="calendar-outline" size={20} color={colors.primary} />
        </Pressable>
      </View>
      {isPickerOpen && !isSubmitting ? (
        <OxygenBirthCalendarSheet
          key={value || 'empty'}
          description="Type DD/MM/YYYY or tap month and year to pick your birth date."
          value={value || undefined}
          onClose={() => setIsPickerOpen(false)}
          onSelect={(selected) => {
            handleChangeText(selected);
            setIsPickerOpen(false);
          }}
        />
      ) : null}
      {errorMessage ? (
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[styles.errorText, { color: colors.error }]}
        >
          {errorMessage}
        </Text>
      ) : (
        <Text style={[styles.helperText, { color: colors.textSecondary }]}>
          You must be 18 or older to play. We only use this to confirm your age.
        </Text>
      )}
      <Pressable
        accessibilityLabel={submitLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: isSubmitDisabled }}
        disabled={isSubmitDisabled}
        onPress={() => {
          void handleSubmit();
        }}
        style={[
          styles.submitButton,
          {
            backgroundColor: isSubmitDisabled ? colors.border : colors.primary,
          },
        ]}
      >
        {isSubmitting ? (
          <ActivityIndicator color={colors.primaryForeground} />
        ) : (
          <Text
            style={[
              styles.submitButtonText,
              { color: colors.primaryForeground },
            ]}
          >
            {submitLabel}
          </Text>
        )}
      </Pressable>
    </View>
  );
}
