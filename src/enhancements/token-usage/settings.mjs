// 刷新价格独立于设置草稿，沿用宿主的价格更新时间。
export function priceSettings({ row, label, toggle, element, locale, t, invoke, notice }) {
  const priceStatus = element('span', 'feature-price-status');
  const refresh = element('button', 'button secondary compact', t('enhancements.tokenUsage.prices.refresh'));
  const renderPriceTime = updatedAt => {
    priceStatus.textContent = updatedAt
      ? t('enhancements.tokenUsage.prices.updatedAt', { date: new Date(updatedAt).toLocaleString(locale()) })
      : t('enhancements.tokenUsage.prices.builtIn');
    refresh.textContent = t(refresh.disabled ? 'enhancements.tokenUsage.prices.refreshing' : 'enhancements.tokenUsage.prices.refresh');
  };
  // 价格更新独立于增强配置的自动保存，按钮反馈本次下载结果。
  label.append(priceStatus);
  refresh.type = 'button';
  refresh.onclick = async () => {
    refresh.disabled = true;
    refresh.textContent = t('enhancements.tokenUsage.prices.refreshing');
    try {
      const result = await invoke('action', { action: 'refresh-token-prices' });
      renderPriceTime(result.tokenPricingUpdatedAt);
      notice(t('enhancements.tokenUsage.prices.updated'));
    } catch (error) {
      notice(t('enhancements.tokenUsage.prices.refreshFailed', { error: String(error) }), true);
    } finally {
      refresh.disabled = false;
      refresh.textContent = t('enhancements.tokenUsage.prices.refresh');
    }
  };
  row.insertBefore(refresh, toggle);
  return {
    render(snapshot) {
      // Token 统计关闭时，宿主没有加载价格表。
      refresh.hidden = priceStatus.hidden = snapshot.tokenPricingUpdatedAt == null;
      if (!refresh.hidden) renderPriceTime(snapshot.tokenPricingUpdatedAt);
    }
  };
}
