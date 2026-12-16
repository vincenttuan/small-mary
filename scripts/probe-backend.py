"""Non-mutating deployed endpoint probes. Never uses a real player token."""
import json
import urllib.request
import sys

url = sys.argv[1]
def request(payload=None):
    req = urllib.request.Request(url,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={'Content-Type': 'text/plain;charset=UTF-8',
                 'Origin': 'https://vincenttuan.github.io'})
    with urllib.request.urlopen(req, timeout=50) as response:
        return json.load(response), response.headers.get('Access-Control-Allow-Origin')

health, cors = request()
assert health == {'service': 'small-mary-secure-game', 'version': 2}, health
print(json.dumps({'check': 'health', 'passed': True, 'cors': cors}))
command = {'action': 'open', 'args': {}, 'requestId': 'probe_readonly_00000001'}
for name, payload, expected in [
    ('monitor-grant-requires-auth', {'command': {'action':'adminGrant','requestId':'probe_admin_grant_0001','args':{'recipientUids':['probe-recipient'],'amount':1000,'reason':'non-mutating probe'}},'idToken':'fake.token.signature'}, 'unauthenticated'),
    ('monitor-suspend-requires-auth', {'command': {'action':'moderate','requestId':'probe_admin_suspend_0001','args':{'targetUid':'probe-recipient','suspended':True,'expectedVersion':0,'reason':'non-mutating probe'}},'idToken':'fake.token.signature'}, 'unauthenticated'),
    ('gift-requires-auth', {'command': {**command, 'action': 'gift', 'revision': 0, 'args': {'recipientUid': 'probe-recipient', 'amount': 50}}, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('search-requires-auth', {'command': {**command, 'action': 'findPlayers', 'revision': 0, 'args': {'query': '', 'offset': 0}}, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('gift-invalid-amount', {'command': {**command, 'action': 'gift', 'revision': 0, 'args': {'recipientUid': 'probe-recipient', 'amount': 51}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
    ('gift-path-injection', {'command': {**command, 'action': 'gift', 'revision': 0, 'args': {'recipientUid': '../victim', 'amount': 50}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
    ('missing-token', {'command': command}, 'unauthenticated'),
    ('forged-token', {'command': command, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('injected-score', {'command': {**command, 'args': {'credits': 999999}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
    ('selected-spin-requires-auth', {'command': {**command, 'action': 'spinSelection', 'revision': 0, 'args': {'bets': [1,0,0,0,0,0,0,0]}}, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('resolved-play-requires-auth', {'command': {**command, 'action': 'playSelection', 'revision': 0, 'args': {'bets': [1,0,0,0,0,0,0,0]}}, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('negative-bet-count', {'command': {**command, 'action': 'spinSelection', 'revision': 0, 'args': {'bets': [-1,0,0,0,0,0,0,0]}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
    ('daily-check-in-requires-auth', {'command': {**command, 'action': 'checkIn', 'revision': 0}, 'idToken': 'fake.token.signature'}, 'unauthenticated'),
    ('daily-rejects-client-date', {'command': {**command, 'action': 'checkIn', 'revision': 0, 'args': {'day': '2099-01-01'}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
    ('daily-rejects-client-amount', {'command': {**command, 'action': 'checkIn', 'revision': 0, 'args': {'amount': 99999}}, 'idToken': 'fake.token.signature'}, 'invalid-argument'),
]:
    result, cors = request(payload)
    # v9 authenticates before reporting command validation details. Valid-identity
    # validation and atomic behavior are covered by the isolated adapter tests.
    expected = 'unauthenticated'
    assert result.get('ok') is False and result.get('error', {}).get('code') == expected, result
    assert cors == '*', f'Browser POST response missing CORS: {cors}'
    print(json.dumps({'check': name, 'passed': True, 'code': expected, 'cors': cors}))
