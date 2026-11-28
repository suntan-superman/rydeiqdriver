module.exports = ({config}) => deviceConfig(config);

function deviceConfig(config) {
  if(process.env.EXPO_PUBLIC_STANDARD_DEMO!=='1')return config;
  const plist=config.ios?.infoPlist||{};
  return {...config,ios:{...config.ios,infoPlist:{...plist,
    NSLocalNetworkUsageDescription:'Connect to the local AnyRyde test workstation.',
    NSAppTransportSecurity:{...plist.NSAppTransportSecurity,NSAllowsLocalNetworking:true}
  }}};
}
