module.exports = ({config}) => deviceConfig(config);

function deviceConfig(config) {
  const mapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (mapsKey) {
    config = {
      ...config,
      ios: { ...config.ios, config: { ...config.ios?.config, googleMapsApiKey: mapsKey } },
      android: { ...config.android, config: {
        ...config.android?.config,
        googleMaps: { ...config.android?.config?.googleMaps, apiKey: mapsKey },
      } },
    };
  }
  if(process.env.EXPO_PUBLIC_STANDARD_DEMO!=='1')return config;
  const plist=config.ios?.infoPlist||{};
  return {...config,ios:{...config.ios,infoPlist:{...plist,
    NSLocalNetworkUsageDescription:'Connect to the local AnyRyde test workstation.',
    NSAppTransportSecurity:{...plist.NSAppTransportSecurity,NSAllowsLocalNetworking:true}
  }}};
}
