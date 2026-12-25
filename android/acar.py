"""Daimi imza açarı: ANDROID_SEED gizli mətnindən hər dəfə eyni açar və sertifikat qurulur (v1).
İstifadə: ANDROID_SEED=... python acar.py <çıxış.p12> <parol>
Mətn özü heç yerdə saxlanmır; eyni mətn həmişə eyni açarı verir."""
import hashlib, hmac, os, sys, datetime
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12


class DRBG:
    def __init__(self, seed: bytes):
        self.k = hashlib.sha256(b'FACTS-android-imza-v1' + seed).digest()
        self.n = 0

    def bytes(self, m):
        out = b''
        while len(out) < m:
            self.n += 1
            out += hmac.new(self.k, self.n.to_bytes(8, 'big'), hashlib.sha256).digest()
        return out[:m]

    def int(self, bits):
        return int.from_bytes(self.bytes(bits // 8), 'big')


def sade(n, r):
    if n < 4:
        return n in (2, 3)
    for p in (3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2; s += 1
    for _ in range(40):
        a = 2 + r.int(1024) % (n - 3)
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def asal(r, e):
    while True:
        p = r.int(1024) | (3 << 1022) | 1
        if p % e != 1 and sade(p, r):
            return p


def acar(seed: bytes):
    r, e = DRBG(seed), 65537
    while True:
        p, q = asal(r, e), asal(r, e)
        if p == q:
            continue
        if p < q:
            p, q = q, p
        n = p * q
        if n.bit_length() != 2048:
            continue
        phi = (p - 1) * (q - 1)
        d = pow(e, -1, phi)
        pub = rsa.RSAPublicNumbers(e, n)
        return rsa.RSAPrivateNumbers(p, q, d, d % (p - 1), d % (q - 1), pow(q, -1, p), pub).private_key()


def main():
    seed = os.environ.get('ANDROID_SEED', '').strip().encode()
    if len(seed) < 20:
        sys.exit('ANDROID_SEED çox qısadır (ən az 20 simvol)')
    k = acar(seed)
    ad = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'FACTS'), x509.NameAttribute(NameOID.COUNTRY_NAME, 'AZ')])
    c = (x509.CertificateBuilder().subject_name(ad).issuer_name(ad).public_key(k.public_key())
         .serial_number(int.from_bytes(hashlib.sha256(b'serial' + seed).digest()[:16], 'big') >> 1)
         .not_valid_before(datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc))
         .not_valid_after(datetime.datetime(2076, 1, 1, tzinfo=datetime.timezone.utc))
         .sign(k, hashes.SHA256()))
    p = sys.argv[2].encode()
    open(sys.argv[1], 'wb').write(pkcs12.serialize_key_and_certificates(
        b'facts', k, c, None, serialization.BestAvailableEncryption(p)))
    print('Sertifikat SHA-256:', c.fingerprint(hashes.SHA256()).hex(':').upper())


if __name__ == '__main__':
    main()
