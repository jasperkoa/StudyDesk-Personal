package com.studydesk.personal.screentime;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class CampusToken {
    // Keep the existing keystore alias so a previously paired installation stays connected.
    private static final String KEY_ALIAS = "studydesk-auto-mail-v1";

    private CampusToken() {}

    private static SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        if (!create) throw new GeneralSecurityException("Campus key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    static synchronized String encrypt(String identity, String token) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        cipher.updateAAD(identity.getBytes(StandardCharsets.UTF_8));
        byte[] bytes = token.getBytes(StandardCharsets.UTF_8);
        try {
            return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":"
                    + Base64.encodeToString(cipher.doFinal(bytes), Base64.NO_WRAP);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    static String decrypt(String identity, String sealed) throws GeneralSecurityException, IOException {
        String[] parts = sealed.split(":", 2);
        if (parts.length != 2) throw new GeneralSecurityException("Encrypted campus token unavailable");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
            cipher.updateAAD(identity.getBytes(StandardCharsets.UTF_8));
            byte[] bytes = cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP));
            try {
                return new String(bytes, StandardCharsets.UTF_8);
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        } catch (IllegalArgumentException error) {
            throw new GeneralSecurityException("Campus token could not be decoded", error);
        }
    }
}
