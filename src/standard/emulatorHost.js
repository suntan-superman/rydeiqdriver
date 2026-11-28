// Only literal LAN or loopback addresses are valid emulator destinations.
export function emulatorHost(platform, configured = process.env.EXPO_PUBLIC_EMULATOR_HOST) {
  const host = configured?.trim() || (platform === 'android' ? '10.0.2.2' : '127.0.0.1');
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(s => !/^(0|[1-9]\d{0,2})$/.test(s) || Number(s)>255)) throw Error('Set EXPO_PUBLIC_EMULATOR_HOST to a private IPv4 address.');
  const [a,b]=parts.map(Number);
  if (!(host==='127.0.0.1'||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168))) throw Error('Public emulator addresses are disabled.');
  return host;
}
