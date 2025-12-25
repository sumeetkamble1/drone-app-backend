import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// =======================
// MongoDB Connection
// =======================
if (!process.env.MONGODB_URI) {
  console.error("❌ MONGODB_URI is missing in .env file");
  process.exit(1);
}

mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => console.log("✅ Connected to MongoDB Atlas"))
  .catch((err) => {
    console.error("❌ MongoDB connection error:", err.message);
    process.exit(1);
  });

// =======================
// MongoDB Schemas
// =======================
const droneSchema = new mongoose.Schema({
  name: { type: String, required: true },
  battery: { type: Number, required: true, min: 0, max: 100 },
  status: {
    type: String,
    enum: ["AVAILABLE", "IN_MISSION"],
    default: "AVAILABLE",
  },
  createdAt: { type: Date, default: Date.now },
});

const missionSchema = new mongoose.Schema({
  name: { type: String, required: true },
  location: { type: String, required: true },
  flightPattern: {
    type: String,
    enum: ["grid", "crosshatch", "perimeter"],
    required: true,
  },
  altitude: { type: Number, required: true, min: 10, max: 500 },
  droneId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Drone",
    required: true,
  },
  status: {
    type: String,
    enum: ["CREATED", "IN_PROGRESS", "COMPLETED", "ABORTED"],
    default: "CREATED",
  },
  progress: { type: Number, default: 0, min: 0, max: 100 },
  createdAt: { type: Date, default: Date.now },
  completedAt: { type: Date },
});

const Drone = mongoose.model("Drone", droneSchema);
const Mission = mongoose.model("Mission", missionSchema);

// =======================
// Mission Simulation
// =======================
const missionSimulations = new Map();

// =======================
// Routes
// =======================
app.get("/api/drones", async (req, res) => {
  try {
    const drones = await Drone.find().sort({ createdAt: -1 });
    res.json(drones);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/drones", async (req, res) => {
  try {
    const { name, battery } = req.body;

    if (!name || battery === undefined) {
      return res.status(400).json({ error: "Name and battery are required" });
    }

    const drone = new Drone({ name, battery });
    await drone.save();
    res.status(201).json(drone);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/missions", async (req, res) => {
  try {
    const missions = await Mission.find()
      .populate("droneId", "name battery")
      .sort({ createdAt: -1 });
    res.json(missions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/missions", async (req, res) => {
  try {
    const { name, location, flightPattern, altitude, droneId } = req.body;

    if (!name || !location || !flightPattern || !altitude || !droneId) {
      return res.status(400).json({ error: "All fields are required" });
    }

    const drone = await Drone.findById(droneId);
    if (!drone || drone.status !== "AVAILABLE") {
      return res.status(400).json({ error: "Drone not available" });
    }

    const mission = new Mission({
      name,
      location,
      flightPattern,
      altitude,
      droneId,
    });

    await mission.save();
    res.status(201).json(mission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/missions/:id/start", async (req, res) => {
  try {
    const mission = await Mission.findById(req.params.id);
    if (!mission || mission.status !== "CREATED") {
      return res.status(400).json({ error: "Mission cannot be started" });
    }

    mission.status = "IN_PROGRESS";
    mission.progress = 0;
    await mission.save();

    await Drone.findByIdAndUpdate(mission.droneId, {
      status: "IN_MISSION",
    });

    startMissionSimulation(mission._id);
    res.json(mission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/missions/:id/abort", async (req, res) => {
  try {
    const mission = await Mission.findById(req.params.id);
    if (!mission || mission.status !== "IN_PROGRESS") {
      return res.status(400).json({ error: "Mission cannot be aborted" });
    }

    mission.status = "ABORTED";
    await mission.save();

    await Drone.findByIdAndUpdate(mission.droneId, {
      status: "AVAILABLE",
    });

    stopMissionSimulation(mission._id);
    res.json(mission);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/stats", async (req, res) => {
  try {
    res.json({
      totalMissions: await Mission.countDocuments(),
      completedMissions: await Mission.countDocuments({ status: "COMPLETED" }),
      totalDrones: await Drone.countDocuments(),
      availableDrones: await Drone.countDocuments({ status: "AVAILABLE" }),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =======================
// Simulation Logic
// =======================
function startMissionSimulation(missionId) {
  if (missionSimulations.has(missionId)) return;

  const interval = setInterval(async () => {
    const mission = await Mission.findById(missionId);
    if (!mission || mission.status !== "IN_PROGRESS") {
      stopMissionSimulation(missionId);
      return;
    }

    mission.progress += 5;

    if (mission.progress >= 100) {
      mission.progress = 100;
      mission.status = "COMPLETED";
      mission.completedAt = new Date();

      await Drone.findByIdAndUpdate(mission.droneId, {
        status: "AVAILABLE",
      });

      stopMissionSimulation(missionId);
    }

    await mission.save();
  }, 2000);

  missionSimulations.set(missionId, interval);
}

function stopMissionSimulation(missionId) {
  if (missionSimulations.has(missionId)) {
    clearInterval(missionSimulations.get(missionId));
    missionSimulations.delete(missionId);
  }
}

// =======================
const PORT = process.env.PORT || 5000;
app.listen(PORT, () =>
  console.log(`🚀 Server running on port ${PORT}`)
);
