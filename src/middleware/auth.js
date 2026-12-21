export function authenticate(tokens) {
  return (req, res, next) => {
    const header = req.get('Authorization') || '';
    const match = header.match(/^Bearer +([^ ]+)$/i);
    const role = match && tokens.get(match[1]);

    if (!role) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid service token',
          requestId: res.get('X-Request-Id')
        }
      });
    }

    req.role = role;
    next();
  };
}

export function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.role)) {
      return res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied',
          requestId: res.get('X-Request-Id')
        }
      });
    }
    next();
  };
}
