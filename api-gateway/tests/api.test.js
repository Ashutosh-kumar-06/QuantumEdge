const request = require('supertest');
jest.mock('firebase-admin', () => {
  const apps = [];
  const identities = {
    'test-token-a': { uid: 'user-a', email: 'alice@example.test' },
    'test-token-b': { uid: 'user-b', email: 'bob@example.test' },
  };
  return {
    apps,
    credential: { applicationDefault: jest.fn(() => ({})), cert: jest.fn(() => ({})) },
    initializeApp: jest.fn(() => { apps.push({}); }),
    auth: jest.fn(() => ({ verifyIdToken: jest.fn(async token => {
      if (!identities[token]) throw new Error('Invalid test token');
      return identities[token];
    }) })),
  };
});
jest.mock('../middleware/rateLimiter', () => ({
  createRateLimiter: () => (req, res, next) => next(),
}));
const { app, httpServer } = require('../index');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const DiscussionPost = require('../models/DiscussionPost');

let mongoServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();
  
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(uri);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
  httpServer.close();
});

describe('API Gateway Endpoints', () => {
  
  describe('GET /health', () => {
    it('should return health status', async () => {
      const res = await request(app).get('/health');
      expect(res.statusCode).toEqual(200);
      expect(res.body).toHaveProperty('status', 'ok');
      expect(res.body.services).toHaveProperty('mongodb');
    });
  });

  describe('POST /api/projects', () => {
    it('should create a new project', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', 'Bearer test-token-a')
        .send({
          title: 'Test Project',
          code: 'print("hello")',
          language: 'python',
          author: 'someone-else'
        });
      
      expect(res.statusCode).toEqual(201);
      expect(res.body).toHaveProperty('_id');
      expect(res.body.title).toEqual('Test Project');
      expect(res.body.code).toEqual('print("hello")');
      expect(res.body.author).toEqual('user-a');
      const denied = await request(app)
        .get(`/api/projects/${res.body._id}`)
        .set('Authorization', 'Bearer test-token-b');
      expect(denied.statusCode).toEqual(403);
    });

    it('should fail without code', async () => {
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', 'Bearer test-token-a')
        .send({
          title: 'Test Project'
        });
      
      expect(res.statusCode).toEqual(400);
      expect(res.body).toHaveProperty('error', 'Code or files is required');
    });
  });

  it('rejects protected routes without a Firebase bearer token', async () => {
    const res = await request(app).post('/api/progress/user-a').send({ moduleId: 'intro', completed: true });
    expect(res.statusCode).toEqual(401);
  });

  it('does not let a verified user modify another user progress record', async () => {
    const res = await request(app)
      .post('/api/progress/user-b')
      .set('Authorization', 'Bearer test-token-a')
      .send({ moduleId: 'intro', completed: true });
    expect(res.statusCode).toEqual(403);
  });

  it('uses verified identity for community authors and votes', async () => {
    const created = await request(app)
      .post('/api/discuss')
      .set('Authorization', 'Bearer test-token-a')
      .send({ title: 'Auth test', content: 'Post body', author: { email: 'victim@example.test' } });
    expect(created.statusCode).toEqual(201);
    expect(created.body.author.email).toEqual('alice@example.test');

    const vote = await request(app)
      .post(`/api/discuss/${created.body._id}/upvote`)
      .set('Authorization', 'Bearer test-token-a')
      .send({ userEmail: 'victim@example.test' });
    expect(vote.statusCode).toEqual(200);
    const post = await DiscussionPost.findById(created.body._id);
    expect(post.upvotedBy).toContain('user-a');
    expect(post.upvotedBy).not.toContain('victim@example.test');
  });

});
