import { StyleSheet } from 'react-native';

export const orderDetailsTimelineCardStyles = StyleSheet.create({
  card: {
    borderRadius: 12,
    padding: 16,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 16,
  },
  timeline: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  timelineTrack: {
    height: 2,
    marginTop: 15,
    marginHorizontal: 34,
    marginBottom: -17,
  },
  timelineStep: {
    flex: 1,
    alignItems: 'center',
    minWidth: 0,
  },
  timelineIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  timelineLabel: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 16,
    width: '100%',
    paddingHorizontal: 4,
  },
  timelineLabelActive: {
    fontWeight: '700',
  },
  timelineSummary: {
    marginTop: 18,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  timelineSummaryCopy: {
    flex: 1,
  },
  timelineSummaryTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  timelineSummaryDescription: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  guidanceBox: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  guidanceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  guidanceIcon: {
    marginTop: 2,
  },
  guidanceText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  trackButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 16,
  },
  trackButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
