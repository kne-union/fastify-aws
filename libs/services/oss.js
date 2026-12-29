const fp = require('fastify-plugin');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
module.exports = fp(async (fastify, options) => {
  const { services } = fastify.aws;
  const createClient = () => {
    return new S3Client({
      region: options.oss?.region,
      credentials: {
        accessKeyId: options.oss?.accessKeyId,
        secretAccessKey: options.oss?.accessKeySecret
      }
    });
  };

  const uploadFile = async ({ file, filename }) => {
    const client = createClient();
    const command = new PutObjectCommand({
      Bucket: options.oss.bucket,
      Key: filename,
      Body: file
    });
    return client.send(command);
  };
  const uploadFileStream = async ({ stream, filename }) => {
    const client = createClient();
    const command = new PutObjectCommand({
      Bucket: options.oss.bucket,
      Key: filename,
      Body: stream
    });
    return client.send(command);
  };
  const downloadFile = async ({ filename }) => {
    const client = createClient();
    const command = new GetObjectCommand({
      Bucket: options.oss.bucket,
      Key: filename
    });
    const response = await client.send(command);
    return response.Body;
  };
  const getFileStream = async ({ filename }) => {
    const client = createClient();
    const command = new GetObjectCommand({
      Bucket: options.oss.bucket,
      Key: filename
    });
    const response = await client.send(command);
    return response.Body;
  };
  const getFileLink = ({ filename, expires }) => {
    const client = createClient();
    const command = new GetObjectCommand({
      Bucket: options.oss.bucket,
      Key: filename
    });
    return getSignedUrl(client, command, { expiresIn: expires });
  };
  const assertFilename = filename => {
    if (typeof filename !== 'string' || !filename.trim()) {
      throw new Error('filename 不能为空');
    }
    return filename;
  };

  const splitBatches = (filenames, size = 1000) => {
    const list = [...new Set(filenames || [])].map(assertFilename);
    const batches = [];
    for (let i = 0; i < list.length; i += size) {
      batches.push(list.slice(i, i + size));
    }
    return batches;
  };

  const failBatch = (batch, err) => batch.map(filename => ({ filename, message: (err && err.message) || String(err) }));

  const deleteFile = async ({ filename }) => {
    assertFilename(filename);
    const client = createClient();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: options.oss.bucket, Key: filename }));
    } catch (err) {
      if (err.name !== 'NoSuchKey') {
        throw err;
      }
    }
  };

  const deleteFiles = async ({ filenames }) => {
    const result = { deleted: [], failed: [] };
    const batches = splitBatches(filenames);
    if (!batches.length) {
      return result;
    }
    const client = createClient();
    for (const batch of batches) {
      try {
        const data = await client.send(new DeleteObjectsCommand({ Bucket: options.oss.bucket, Delete: { Objects: batch.map(Key => ({ Key })) } }));
        const errors = new Map((data.Errors || []).filter(item => item.Code !== 'NoSuchKey').map(item => [item.Key, item]));
        batch.forEach(filename => {
          const err = errors.get(filename);
          if (err) {
            result.failed.push({ filename, message: err.Message || err.Code });
          } else {
            result.deleted.push(filename);
          }
        });
      } catch (err) {
        result.failed.push(...failBatch(batch, err));
      }
    }
    return result;
  };

  services.oss = {
    createClient,
    uploadFile,
    uploadFileStream,
    getFileLink,
    downloadFile,
    getFileStream,
    deleteFile,
    deleteFiles
  };
});
