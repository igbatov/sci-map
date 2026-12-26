/**
 * Creates an authenticated HTTP request function for Firebase REST APIs.
 * @param credential
 * @returns {function(*, {}=): Promise<Response>}
 */
function firebaseRequest(credential) {
  let token;
  let refreshAt = 0;
  return async (url, options = {}) => {
    if (Date.now() >= refreshAt) {
      token = await credential.getAccessToken();
      refreshAt = Date.now() + (token.expires_in - 60) * 1000;
    }
    const response = await fetch(url, {
      ...options, redirect: 'error',
      headers: {...options.headers, Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json'},
    });
    if (!response.ok) {
      throw new Error(`Firebase ${options.method || 'GET'} ${url.split('?')[0]} failed (${response.status})`);
    }
    return response;
  };
}

function realtimeEndpoint(databaseURL) {
  if (!/^https:\/\/[a-z0-9-]+\.(firebaseio\.com|[a-z0-9-]+\.firebasedatabase\.app)\/?$/.test(databaseURL)) {
    throw new Error('Specify the Firebase Realtime Database HTTPS URL');
  }
  return databaseURL.replace(/\/$/, '') + '/.json';
}

async function realtimeExport(request, databaseURL) {
  const response = await request(realtimeEndpoint(databaseURL) + '?format=export');
  return response.body;
}

async function restoreRealtime(request, databaseURL, body) {
  JSON.parse(body); // Reject malformed snapshots before replacing the root.
  await request(realtimeEndpoint(databaseURL) + '?writeSizeLimit=unlimited&print=silent', {
    method: 'PUT', body,
  });
}

module.exports = {firebaseRequest, realtimeEndpoint, realtimeExport, restoreRealtime};
