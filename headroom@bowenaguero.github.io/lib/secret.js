// SPDX-License-Identifier: MIT
//
// Stores the claude.ai session key in the user's keyring through libsecret,
// so it never sits in GSettings or a plain file. libsecret is loaded lazily so
// that the rest of the extension still works on systems without it.

const ATTRIBUTES = {kind: 'claude-session-key'};
const MISSING = 'libsecret (gir1.2-secret-1 or libsecret) is not installed';

let _secret;
let _schema = null;

async function loadSecret() {
    if (_secret === undefined) {
        try {
            _secret = (await import('gi://Secret')).default;
        } catch (e) {
            console.warn(`Headroom: ${MISSING}: ${e.message}`);
            _secret = null;
        }
    }
    return _secret;
}

function schemaFor(Secret) {
    _schema ??= new Secret.Schema(
        'io.github.bowenaguero.Headroom',
        Secret.SchemaFlags.NONE,
        {kind: Secret.SchemaAttributeType.STRING});
    return _schema;
}

/**
 * @returns {Promise<boolean>} whether session keys can be stored here
 */
export async function isAvailable() {
    return (await loadSecret()) !== null;
}

/**
 * @param {Gio.Cancellable|null} cancellable cancels the lookup
 * @returns {Promise<string|null>} the saved session key, or null
 */
export async function lookupSessionKey(cancellable = null) {
    const Secret = await loadSecret();
    if (!Secret)
        return null;
    return new Promise((resolve, reject) => {
        Secret.password_lookup(schemaFor(Secret), ATTRIBUTES, cancellable, (_src, res) => {
            try {
                resolve(Secret.password_lookup_finish(res) || null);
            } catch (e) {
                reject(e);
            }
        });
    });
}

/**
 * Saves the session key, or clears it when `key` is empty.
 *
 * @param {string} key session key
 * @returns {Promise<void>}
 */
export async function storeSessionKey(key) {
    const Secret = await loadSecret();
    if (!Secret)
        throw new Error(MISSING);
    const schema = schemaFor(Secret);
    return new Promise((resolve, reject) => {
        const done = finish => (_src, res) => {
            try {
                finish(res);
                resolve();
            } catch (e) {
                reject(e);
            }
        };
        if (!key) {
            Secret.password_clear(schema, ATTRIBUTES, null,
                done(res => Secret.password_clear_finish(res)));
        } else {
            Secret.password_store(schema, ATTRIBUTES, Secret.COLLECTION_DEFAULT,
                'Headroom: claude.ai session key', key, null,
                done(res => Secret.password_store_finish(res)));
        }
    });
}
