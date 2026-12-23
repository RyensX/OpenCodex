// 安装标识和启动状态在本次启动器生命周期内跨开关复用。
export function trackApplication(emit) {
  let launched = false;
  let clientId;
  return {
    get clientId() {
      return clientId ??= localStorage.getItem('usage.id') || crypto.randomUUID();
    },
    launch() {
      if (launched) return;
      launched = true;
      if (!localStorage.getItem('usage.id')) {
        localStorage.setItem('usage.id', clientId);
        emit('first_launch', 'desktop');
      }
      emit('app_launch', 'desktop');
    },
    active(clientType, onceToday) {
      onceToday('app_active', () => emit('app_active', clientType));
    }
  };
}
