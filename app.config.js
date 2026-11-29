module.exports = ({config}) => deviceConfig(config);

function deviceConfig(config) {
  const iosKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY;
  const androidKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY;
  if (iosKey) config = {...config, ios:{...config.ios,config:{...config.ios?.config,googleMapsApiKey:iosKey}}};
  if (androidKey) config = {...config, android:{...config.android,config:{...config.android?.config,
    googleMaps:{...config.android?.config?.googleMaps,apiKey:androidKey}}}};
  if(process.env.EXPO_PUBLIC_STANDARD_DEMO!=='1')return config;
  const plist=config.ios?.infoPlist||{};
  return {...config,ios:{...config.ios,infoPlist:{...plist,
    NSLocalNetworkUsageDescription:'Connect to the local AnyRyde test workstation.',
    NSAppTransportSecurity:{...plist.NSAppTransportSecurity,NSAllowsLocalNetworking:true}
  }}};
}
