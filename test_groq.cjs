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
const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
const apiKey = JSON.parse(decryptData(vault['caelura_groq_key']));

async function testGroq() {
  const payload = {
    model: 'llama-3.3-70b-versatile',
    messages: [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: 'Where is the file button?' }
    ],
    max_tokens: 4000,
    temperature: 0.7
  };

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });
    
    if (!res.ok) {
      console.log("FAILED:", res.status, await res.text());
    } else {
      const data = await res.json();
      console.log("SUCCESS:", data.choices[0].message.content);
    }
  } catch (e) {
    console.error("ERROR:", e);
  }
}
testGroq();
