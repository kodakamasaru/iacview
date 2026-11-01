// 抽出（配線）: 部品を経由して書かれる配線を読む。ロードバランサーの背後は NIC の関連付け、
// Front Door のオリジンはオリジングループを経由する。
import { allRefsOf, refsOfType, resourcesOfType } from '../plan.mjs';
import { relation } from '../relation.mjs';
import { nicsOf } from './network.mjs';

const POOL = 'azurerm_lb_backend_address_pool';

const flow = (source, target, label, address) => relation({ type: 'flow', from: source, to: target, detail: { label }, evidence: [{ text: label, address }], key: address });

/** バックエンドプールを持つ入口。ロードバランサーはプールの親、Application Gateway は直接の参照 */
function frontendsOfPool(expr, index) {
  return allRefsOf(expr, index).flatMap((a) => {
    const r = index.get(a);
    return r.type === POOL ? refsOfType(r.expressions.loadbalancer_id, index, 'azurerm_lb') : r.type === 'azurerm_application_gateway' || r.type === 'azurerm_lb' ? [a] : [];
  });
}

const POOL_ASSOCIATIONS = ['azurerm_network_interface_backend_address_pool_association', 'azurerm_network_interface_application_gateway_backend_address_pool_association'];

/** NIC の関連付けで、入口 → VM */
function poolAssociationFlows(index, nodes, isTarget) {
  return POOL_ASSOCIATIONS.flatMap((type) => resourcesOfType(index, type)).flatMap((assoc) => {
    const frontends = frontendsOfPool(assoc.expressions.backend_address_pool_id, index);
    const backendNics = refsOfType(assoc.expressions.network_interface_id, index, 'azurerm_network_interface');
    const backends = nodes.filter((r) => nicsOf(r, index).some((nic) => backendNics.includes(nic)));
    return frontends.flatMap((frontend) => backends.filter((b) => isTarget(frontend) && isTarget(b.address)).map((b) => flow(frontend, b.address, 'バックエンド', assoc.address)));
  });
}

/** スケールセットは NIC のブロックにプールを書く */
function scaleSetFlows(nodes, index, isTarget) {
  return nodes.flatMap((r) =>
    frontendsOfPool(r.expressions.network_interface, index).filter(isTarget).map((frontend) => flow(frontend, r.address, 'バックエンド', r.address)),
  );
}

/** オリジン → オリジングループ → Front Door */
function originFlows(index, isTarget) {
  return resourcesOfType(index, 'azurerm_cdn_frontdoor_origin').flatMap((origin) => {
    const groups = refsOfType(origin.expressions.cdn_frontdoor_origin_group_id, index, 'azurerm_cdn_frontdoor_origin_group');
    const profiles = groups.flatMap((g) => refsOfType(index.get(g).expressions.cdn_frontdoor_profile_id, index, 'azurerm_cdn_frontdoor_profile'));
    const targets = [...new Set(allRefsOf(origin.expressions, index))].filter((a) => isTarget(a) && !profiles.includes(a));
    return profiles.flatMap((profile) => targets.map((target) => flow(profile, target, 'オリジン', origin.address)));
  });
}

export const wiringFlows = (index, nodes, isTarget) => [...poolAssociationFlows(index, nodes, isTarget), ...scaleSetFlows(nodes, index, isTarget), ...originFlows(index, isTarget)];
