const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const { Mutex } = require("./mutex");

const jobsFile = path.join(config.dataDir, "jobs.json");
const mutex = new Mutex();

const JOB_STATUSES = {
  PENDING: "pending",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  FAILED: "failed"
};

async function ensureDataDir() {
  await fs.mkdir(config.dataDir, { recursive: true });
}

async function readJobs() {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(jobsFile, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeJobs(jobs) {
  await ensureDataDir();
  await fs.writeFile(jobsFile, JSON.stringify(jobs, null, 2), "utf8");
}

/**
 * Create a new async job record.
 * @param {Object} input
 * @param {string} input.type - Job type (e.g. "seedance-video", "hunyuan-3d")
 * @param {string} input.providerJobId - ID returned by the provider
 * @param {string} input.providerId - Provider ID (e.g. "seedance")
 * @param {Object} input.payload - Original request payload
 * @param {Object} [input.metadata] - Extra data (e.g. provider endpoint, auth)
 * @returns {Promise<Object>} The created job
 */
async function createJob(input) {
  return mutex.runExclusive(async () => {
    const jobs = await readJobs();
    const job = {
      id: `job_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
      status: JOB_STATUSES.PENDING,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pollCount: 0,
      ...input
    };
    jobs.unshift(job);
    await writeJobs(jobs);
    return job;
  });
}

/**
 * Update an existing job.
 * @param {string} jobId
 * @param {Object} updates - Fields to update
 * @returns {Promise<Object>} The updated job
 */
async function updateJob(jobId, updates) {
  return mutex.runExclusive(async () => {
    const jobs = await readJobs();
    const index = jobs.findIndex((j) => j.id === jobId);
    if (index === -1) {
      const error = new Error(`Job not found: ${jobId}`);
      error.statusCode = 404;
      throw error;
    }
    jobs[index] = {
      ...jobs[index],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    await writeJobs(jobs);
    return jobs[index];
  });
}

/**
 * Get a job by its ID.
 * @param {string} jobId
 * @returns {Promise<Object|null>}
 */
async function getJob(jobId) {
  const jobs = await readJobs();
  return jobs.find((j) => j.id === jobId) || null;
}

/**
 * Get a job by the provider's job ID.
 * @param {string} providerJobId
 * @returns {Promise<Object|null>}
 */
async function getJobByProviderJobId(providerJobId) {
  const jobs = await readJobs();
  return jobs.find((j) => j.providerJobId === providerJobId) || null;
}

/**
 * List all jobs, optionally filtered by status.
 * @param {Object} [options]
 * @param {string} [options.status] - Filter by status
 * @param {string} [options.type] - Filter by type
 * @returns {Promise<Object[]>}
 */
async function listJobs(options = {}) {
  const jobs = await readJobs();
  return jobs.filter((job) => {
    if (options.status && job.status !== options.status) return false;
    if (options.type && job.type !== options.type) return false;
    return true;
  });
}

/**
 * Find pending/running jobs that are due for polling.
 * @param {number} [maxAge=300000] - Max age in ms before considering a job stale (default 5 minutes)
 * @returns {Promise<Object[]>}
 */
async function findPollableJobs(maxAge = 300000) {
  const jobs = await readJobs();
  const now = Date.now();
  return jobs.filter((job) => {
    if (job.status !== JOB_STATUSES.PENDING && job.status !== JOB_STATUSES.RUNNING) return false;
    const age = now - new Date(job.updatedAt).getTime();
    return age <= maxAge;
  });
}

/**
 * Clean up old completed/failed jobs.
 * @param {number} [maxAge=86400000] - Max age in ms (default 24 hours)
 * @returns {Promise<number>} Number of jobs removed
 */
async function cleanupJobs(maxAge = 86400000) {
  return mutex.runExclusive(async () => {
    const jobs = await readJobs();
    const now = Date.now();
    const before = jobs.length;
    const remaining = jobs.filter((job) => {
      if (job.status === JOB_STATUSES.PENDING || job.status === JOB_STATUSES.RUNNING) return true;
      const age = now - new Date(job.updatedAt).getTime();
      return age <= maxAge;
    });
    await writeJobs(remaining);
    return before - remaining.length;
  });
}

module.exports = {
  JOB_STATUSES,
  createJob,
  updateJob,
  getJob,
  getJobByProviderJobId,
  listJobs,
  findPollableJobs,
  cleanupJobs
};
