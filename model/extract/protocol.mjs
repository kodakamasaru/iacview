const NAME_OF_NUMBER = Object.freeze({ 1: 'icmp', 6: 'tcp', 17: 'udp', 58: 'icmpv6' });

export const protocolName = (protocol) => (protocol == null ? protocol : (NAME_OF_NUMBER[protocol] ?? String(protocol).toLowerCase()));
