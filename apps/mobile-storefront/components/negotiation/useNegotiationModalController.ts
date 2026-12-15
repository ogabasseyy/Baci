import { MAX_AUTO_NEGOTIATION_DISCOUNT_RATE } from '@baci/shared/lib';
import type { ImpactFeedbackStyle } from 'expo-haptics';
import { useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { createLogger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { buildNegotiationPayload } from './build-negotiation-payload';
import type { NegotiationStatus } from './NegotiationModalView';
import { NEGOTIATION_CHEAPER_BUTTON_THRESHOLD } from './negotiation.constants';
import { getNegotiationCustomerContact } from './negotiation-customer-auth';
import type { NegotiationCustomerContact } from './negotiation-customer-contact';
import {
  ensureNegotiationNativeModules,
  getNegotiationHapticsModule,
  getNegotiationImagePickerModule,
} from './negotiation-native-modules';
import { computeCounterOffer } from './negotiation-offer-helpers';
import {
  type NegotiationAttempt,
  prepareNegotiationAttempt,
} from './prepare-negotiation-attempt';
import type { UseNegotiationModalControllerParams } from './useNegotiationModalController.types';

const log = createLogger('NegotiationModal');
void ensureNegotiationNativeModules();

export function useNegotiationModalController({
  currentPrice,
  isNegotiable = true,
  itemInfo,
  merchantId,
  onAcceptedPrice,
  successMessageFormatter,
  type,
  visible,
  cartItems,
  prefillPhone,
}: UseNegotiationModalControllerParams) {
  const [offer, setOffer] = useState('');
  const attempt = useRef<NegotiationAttempt | null>(null);
  const submittingReview = useRef(false);
  const [reviewPending, setReviewPending] = useState(false);
  const [status, setStatus] = useState<NegotiationStatus>('input');
  const [message, setMessage] = useState('');
  const [attemptCount, setAttemptCount] = useState(0);
  const [counterOffer, setCounterOffer] = useState<number | null>(null);
  const [uploadFile, setUploadFile] = useState<string | null>(null);
  const [uploadLink, setUploadLink] = useState('');
  const [phone, setPhone] = useState(prefillPhone ?? '');

  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible && !reviewPending) {
      setOffer('');
      setMessage('');
      setAttemptCount(0);
      setCounterOffer(null);
      setUploadFile(null);
      setUploadLink('');
      setPhone(prefillPhone ?? '');
      if (isNegotiable === false) {
        setStatus('final');
        setMessage('This is already the best price.');
      } else {
        setStatus('input');
      }
    }
  }

  const triggerHaptic = (style?: ImpactFeedbackStyle) => {
    const hapticsModule = getNegotiationHapticsModule();
    if (Platform.OS !== 'ios' || !hapticsModule) {
      return;
    }

    hapticsModule
      .impactAsync(style ?? hapticsModule.ImpactFeedbackStyle.Light)
      .catch(() => {
        // Haptics are best-effort; ignore failures (e.g. unsupported device).
      });
  };

  const handleSubmitOffer = (offerAmount: number) => {
    setStatus('processing');
    triggerHaptic(getNegotiationHapticsModule()?.ImpactFeedbackStyle?.Medium);

    setTimeout(() => {
      const discountPercentage = 1 - offerAmount / currentPrice;

      if (isNegotiable === false) {
        setStatus('final');
        setMessage('This is already the best price.');
        return;
      }

      if (discountPercentage <= MAX_AUTO_NEGOTIATION_DISCOUNT_RATE) {
        setStatus('success');
        setOffer(offerAmount.toString());
        setMessage(successMessageFormatter(offerAmount));
        triggerHaptic(
          getNegotiationHapticsModule()?.ImpactFeedbackStyle?.Heavy
        );
        onAcceptedPrice?.(offerAmount);
        return;
      }

      const { proposedCounter, replyMessage } = computeCounterOffer(
        attemptCount,
        currentPrice
      );

      if (attemptCount >= NEGOTIATION_CHEAPER_BUTTON_THRESHOLD) {
        setStatus('upload');
        setMessage(
          "You're looking for a serious discount! Upload evidence of a lower price elsewhere and a merchant will review your request."
        );
        return;
      }

      setStatus('failed');
      setCounterOffer(proposedCounter);
      setMessage(replyMessage);
      setAttemptCount((previous) => previous + 1);
      triggerHaptic(getNegotiationHapticsModule()?.ImpactFeedbackStyle?.Medium);
    }, 1500);
  };

  const handleAcceptCounter = () => {
    if (!counterOffer) {
      return;
    }

    setStatus('success');
    setOffer(counterOffer.toString());
    setMessage(successMessageFormatter(counterOffer));
    triggerHaptic(getNegotiationHapticsModule()?.ImpactFeedbackStyle?.Heavy);
    onAcceptedPrice?.(counterOffer);
  };

  const submitMerchantRequest = async (
    link: string,
    customerContact: NegotiationCustomerContact
  ) => {
    if (!merchantId) {
      Alert.alert('Error', 'Unable to identify merchant. Please try again.');
      return;
    }

    const handleSubmitFailure = (
      error: unknown,
      message = 'Failed to submit request. Please try again.'
    ) => {
      log.error('Failed to submit request:', error);
      Alert.alert('Error', message);
      setStatus('upload');
    };

    const payload = buildNegotiationPayload({
      currentPrice,
      itemInfo,
      type,
      cartItems,
      merchantId,
      customerContact,
      offer,
    });
    if (!payload) {
      handleSubmitFailure(
        new Error('Missing cart snapshot'),
        'Whole-cart negotiations require at least one cart item.'
      );
      return;
    }
    const prepared = await prepareNegotiationAttempt(
      attempt.current,
      payload,
      link,
      uploadFile
    );
    attempt.current = prepared;
    const { id, session_id, evidence_url } = prepared;
    try {
      const { error } = await supabase.from('negotiation_requests').insert({
        ...payload,
        id,
        session_id,
        evidence_url,
      });

      if (error) {
        handleSubmitFailure(error);
        return;
      }

      attempt.current = null;
      setStatus('submitted');
      setMessage(
        "Request submitted! We'll notify you as soon as the merchant reviews your offer."
      );
      triggerHaptic(getNegotiationHapticsModule()?.ImpactFeedbackStyle?.Heavy);
    } catch (error) {
      handleSubmitFailure(error);
    }
  };

  const handleUploadSubmit = async () => {
    if (submittingReview.current) return;
    const normalizedLink = uploadLink.trim();
    if (!uploadFile && !normalizedLink) {
      Alert.alert('Evidence Required', 'Please add a photo or link as proof.');
      return;
    }

    if (!merchantId) {
      Alert.alert('Error', 'Unable to identify merchant. Please try again.');
      return;
    }

    // A second press can arrive before React replaces the upload form.
    submittingReview.current = true;
    setReviewPending(true);
    try {
      setStatus('processing');
      const customerContact = await getNegotiationCustomerContact(phone);
      if (customerContact.errorMessage) {
        setStatus('upload');
        Alert.alert('Error', customerContact.errorMessage);
        return;
      }

      await submitMerchantRequest(normalizedLink, customerContact);
    } catch (error) {
      log.error('Failed to upload negotiation evidence:', error);
      Alert.alert(
        'Upload failed',
        'Unable to upload evidence image. Please try again or use a link.'
      );
      setStatus('upload');
    } finally {
      submittingReview.current = false;
      setReviewPending(false);
    }
  };

  const pickImage = async () => {
    await ensureNegotiationNativeModules();

    const imagePickerModule = getNegotiationImagePickerModule();
    if (!imagePickerModule) {
      Alert.alert(
        'Not Supported',
        'Image picking is not supported on this platform.'
      );
      return;
    }

    const result = await imagePickerModule.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
    });

    if (!result.canceled && result.assets[0]) {
      attempt.current = null;
      setUploadFile(result.assets[0].uri);
      triggerHaptic();
    }
  };

  return {
    attemptCount,
    backFromUpload: () => setStatus('failed'),
    counterOffer,
    handleAcceptCounter,
    handleSubmitOffer,
    handleUploadSubmit,
    message,
    offer,
    openUpload: () => setStatus('upload'),
    phone,
    pickImage,
    resetToInput: () => setStatus('input'),
    setOffer,
    setPhone,
    setUploadLink,
    status,
    uploadFile,
    uploadLink,
  };
}
