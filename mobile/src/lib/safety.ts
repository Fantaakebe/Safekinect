import { router } from 'expo-router';
import { Alert } from 'react-native';

import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { ReportReason } from '@/lib/types';

export const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: 'scam', label: 'Scam or asking for money' },
  { id: 'inappropriate', label: 'Inappropriate messages or photos' },
  { id: 'harassment', label: 'Harassment or threats' },
  { id: 'safety', label: 'Safety concern about a child' },
  { id: 'fake_profile', label: 'Fake profile or impersonation' },
  { id: 'no_show', label: 'Didn’t show up' },
  { id: 'other', label: 'Something else' },
];

export type ReportInput = {
  targetId: string;
  reason: ReportReason;
  details?: string;
  messageId?: string;
  reviewId?: string;
  block: boolean;
};

export async function reportUser(input: ReportInput): Promise<void> {
  const { error } = await supabase.rpc('report_user', {
    p: {
      target_id: input.targetId,
      reason: input.reason,
      details: input.details?.trim() || null,
      message_id: input.messageId ?? null,
      review_id: input.reviewId ?? null,
      block: input.block,
    },
  });
  if (error) throw error;
}

export async function blockUser(targetId: string): Promise<void> {
  const { error } = await supabase.rpc('block_user', { p_target: targetId });
  if (error) throw error;
}

/** Asks to confirm, blocks, then leaves the conversation/profile for the Matches tab. */
export function confirmBlock(targetId: string, name: string, onError: (message: string) => void) {
  Alert.alert(
    `Block ${name}?`,
    'You’ll stop seeing each other everywhere in SafeKinect and your match will end. They won’t be told. ' +
      'This can’t be undone.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: () =>
          blockUser(targetId).then(
            () => {
              if (router.canDismiss()) router.dismissAll();
              router.navigate('/matches');
            },
            (e) => onError(friendlyError(e, 'We couldn’t block them right now. Please try again.')),
          ),
      },
    ],
  );
}

/** Opens the report form. */
export function openReport(params: { targetId: string; name: string; messageId?: string; reviewId?: string }) {
  router.push({ pathname: '/report', params });
}
