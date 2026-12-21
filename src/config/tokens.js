export function loadTokens(env) {
  const tokens = new Map();

  function addToken(token, role) {
    if (!token || !/^[A-Za-z0-9._~+/-]{32,}=*$/.test(token)) {
      throw new Error(`Set a valid ${role} token with at least 32 characters.`);
    }
    if (tokens.has(token)) {
      throw new Error('Each service token must be unique.');
    }
    tokens.set(token, role);
  }

  addToken(env.CHECKOUT_TOKEN, 'checkout');
  addToken(env.OPS_TOKEN, 'operations');
  addToken(env.REPORT_TOKEN, 'reporting');

  // Keep the old token working while the caller switches to the new one.
  if (env.CHECKOUT_TOKEN_PREVIOUS) addToken(env.CHECKOUT_TOKEN_PREVIOUS, 'checkout');
  if (env.OPS_TOKEN_PREVIOUS) addToken(env.OPS_TOKEN_PREVIOUS, 'operations');
  if (env.REPORT_TOKEN_PREVIOUS) addToken(env.REPORT_TOKEN_PREVIOUS, 'reporting');

  return tokens;
}
