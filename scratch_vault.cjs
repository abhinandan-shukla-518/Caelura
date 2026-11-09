const fs = require('fs');
const crypto = require('crypto');
const VAULT_KEY = crypto.scryptSync('CaeluraLocalVaultMasterKey2026', 'salt_caelura_local', 32);

function decryptData(encryptedObj) {
  try {
    const iv = Buffer.from(encryptedObj.iv, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', VAULT_KEY, iv);
    let decrypted = decipher.update(encryptedObj.data, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (e) {
    return null;
  }
}

const vaultPath = 'C:\\Users\\apurva shukla\\AppData\\Roaming\\caelura\\caelura_vault.json';
if (fs.existsSync(vaultPath)) {
  const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
  console.log("Vault keys:", Object.keys(vault));
  if (vault['caelura_groq_key']) {
    console.log("Found groq key in vault!");
  }
} else {
  console.log("No vault found at", vaultPath);
}
