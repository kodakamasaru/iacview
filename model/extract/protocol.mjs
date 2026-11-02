// 抽出（プロトコル）: 番号で書かれたプロトコルを名前にそろえる。番号は IANA の割り当てで、クラウドによらない
const NAME_OF_NUMBER = Object.freeze({ 1: 'icmp', 6: 'tcp', 17: 'udp', 58: 'icmpv6' });

export const protocolName = (protocol) => (protocol == null ? protocol : (NAME_OF_NUMBER[protocol] ?? String(protocol).toLowerCase()));
