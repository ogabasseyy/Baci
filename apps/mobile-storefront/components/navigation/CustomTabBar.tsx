import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useKeyboard } from '@/hooks/use-keyboard';
import { CustomTabBarChrome } from './CustomTabBarChrome';
import { shouldHideTabBarForRoute } from './tab-bar-visibility';

type CustomTabBarProps = BottomTabBarProps & {
  preloadProtectedTabs?: boolean;
};

export function CustomTabBar({
  preloadProtectedTabs = false,
  ...props
}: CustomTabBarProps) {
  const activeRouteName = props.state.routes[props.state.index]?.name ?? '';
  const { isKeyboardVisible } = useKeyboard();

  if (isKeyboardVisible || shouldHideTabBarForRoute(activeRouteName)) {
    return null;
  }

  return (
    <CustomTabBarChrome
      {...props}
      activeRouteName={activeRouteName}
      preloadProtectedTabs={preloadProtectedTabs}
    />
  );
}
