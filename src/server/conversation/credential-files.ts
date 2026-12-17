const credentialNames = [
  /^\.env(?:rc|\..+)?$/i,
  /\.env$/i,
  /^\.(?:npmrc|netrc|pgpass|pypirc|htpasswd|git-credentials|dockercfg|my\.cnf|boto|s3cfg)$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|gpg|asc|tfvars|tfstate)$/i,
  /credential|secret|passw(?:or)?d|kubeconfig/i,
  /(?:^|[._-])(?:auth|tokens?|service[._-]?account)(?:[._-]|$)/i,
]
const exampleName = /[._-](?:example|sample|template|dist)$/i

export function isCredentialFile(name: string) {
  return !exampleName.test(name) && credentialNames.some((pattern) => pattern.test(name))
}
