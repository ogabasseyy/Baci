import { StyleSheet } from 'react-native';

/**
 * Cell + content styles for the virtualized home feed. Grid cells mirror the
 * shipping `category/[slug]` 2-col precedent (flex:1 wrapper + index%2 gutter);
 * list/editorial cells fill the row and self-inset via the card's own margins.
 */
export const homeFeedStyles = StyleSheet.create({
  productWrapper: {
    flex: 1,
  },
  productLeft: {
    paddingLeft: 16,
    paddingRight: 8,
  },
  productRight: {
    paddingLeft: 8,
    paddingRight: 16,
  },
  fullWidthCell: {
    width: '100%',
  },
  inFeedAdCell: {
    paddingHorizontal: 16,
    width: '100%',
  },
  inFeedAdMeasurementPlaceholder: {
    minHeight: 82,
  },
  productEndSentinel: {
    height: 1,
    width: '100%',
  },
});
