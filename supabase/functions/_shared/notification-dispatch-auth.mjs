export function isInternalNewOrderDispatch(authorization, serviceRoleKey, eventType) {
  return eventType === 'new_order'
    && typeof serviceRoleKey === 'string'
    && serviceRoleKey.length > 0
    && authorization === `Bearer ${serviceRoleKey}`;
}
