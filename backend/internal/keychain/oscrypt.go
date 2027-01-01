package keychain

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha1" //nolint:gosec // Required by Chromium OSCrypt v10 specification (PBKDF2-HMAC-SHA1).
	"errors"

	"golang.org/x/crypto/pbkdf2"
)

const (
	osCryptV10Prefix     = "v10"
	osCryptSalt          = "saltysalt"
	osCryptMacIterations = 1003
	osCryptKeyLength     = 16
)

var osCryptIV = bytes.Repeat([]byte{' '}, aes.BlockSize)

// IsElectronOSCryptV10 reports whether blob carries Chromium's macOS v10 prefix.
func IsElectronOSCryptV10(blob []byte) bool {
	return len(blob) > len(osCryptV10Prefix) && string(blob[:len(osCryptV10Prefix)]) == osCryptV10Prefix
}

// UnwrapElectronOSCryptV10 decrypts a macOS Electron safeStorage.encryptString
// blob (Chromium OSCrypt v10: PBKDF2-HMAC-SHA1 + AES-128-CBC with 16-space IV).
func UnwrapElectronOSCryptV10(blob, keychainPassword []byte) ([]byte, error) {
	if !IsElectronOSCryptV10(blob) {
		return nil, errors.New("missing OSCrypt v10 prefix")
	}
	ciphertext := blob[len(osCryptV10Prefix):]
	if len(ciphertext) == 0 || len(ciphertext)%aes.BlockSize != 0 {
		return nil, errors.New("invalid OSCrypt v10 ciphertext length")
	}
	derivedKey := pbkdf2.Key(keychainPassword, []byte(osCryptSalt), osCryptMacIterations, osCryptKeyLength, sha1.New)
	block, err := aes.NewCipher(derivedKey)
	if err != nil {
		return nil, err
	}
	plain := make([]byte, len(ciphertext))
	cipher.NewCBCDecrypter(block, osCryptIV).CryptBlocks(plain, ciphertext)
	return unpadPKCS7(plain, aes.BlockSize)
}

func unpadPKCS7(data []byte, blockSize int) ([]byte, error) {
	if len(data) == 0 || len(data)%blockSize != 0 {
		return nil, errors.New("invalid PKCS7 block length")
	}
	pad := int(data[len(data)-1])
	if pad == 0 || pad > blockSize || pad > len(data) {
		return nil, errors.New("invalid PKCS7 padding")
	}
	for i := len(data) - pad; i < len(data); i++ {
		if int(data[i]) != pad {
			return nil, errors.New("corrupt PKCS7 padding")
		}
	}
	return data[:len(data)-pad], nil
}
