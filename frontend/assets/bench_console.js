const { createApp, ref, computed, onMounted } = Vue;

async function drumFetch(path, options, token) {
  const headers = Object.assign({ "Content-Type": "application/json" }, (options && options.headers) || {});
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(path, Object.assign({}, options || {}, { headers }));
  const text = await res.text();
  let data = {};
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = { message: text }; }
  }
  return { status: res.status, data };
}

createApp({
  setup() {
    const token = ref(sessionStorage.getItem("drumcan_token") || "");
    const display = ref(sessionStorage.getItem("drumcan_name") || "");
    const username = ref("can01");
    const password = ref("can01");
    const err = ref("");
    const busy = ref(false);
    const channels = ref([]);
    const folio = ref([]);
    const scrap = ref([]);
    const board = ref({ channels: [] });
    const preview = ref(null);
    const form = ref({
      channel: "CAN_A",
      arbitration_hex: "1A0",
      extended: false,
      brs: 1,
      brs_data: 1,
      esi: 0,
      dlc: 8,
      payload_hex: "0102030405060708",
      remote: false,
      sequence: 13,
      ecu_name: "INV-A",
      fd: true,
    });

    const util = computed(() => {
      const rows = (board.value && board.value.channels) || [];
      if (!rows.length) return 0;
      return Math.max(...rows.map((r) => Number(r.load_pct || 0)));
    });
    const arb = computed(() => {
      const box = (board.value && board.value.arbitration) || {};
      return { leases: box.leases || [], contests: box.contests || [] };
    });
    const bytes = computed(() => {
      const hx = String(form.value.payload_hex || "").replace(/\s+/g, "");
      const out = [];
      for (let i = 0; i + 1 < hx.length; i += 2) out.push(hx.slice(i, i + 2).toUpperCase());
      return out;
    });

    async function refresh() {
      if (!token.value) return;
      const me = await drumFetch("/api/session/me", {}, token.value);
      if (me.status !== 200) {
        logout(false);
        return;
      }
      display.value = me.data.display_name || display.value;
      const ch = await drumFetch("/api/registry/channels", {}, token.value);
      channels.value = (ch.data && ch.data.channels) || [];
      if (channels.value.length && !channels.value.some((c) => c.name === form.value.channel)) {
        form.value.channel = channels.value[0].name;
      }
      const book = await drumFetch("/api/logbook", {}, token.value);
      folio.value = (book.data && book.data.rows) || [];
      const sc = await drumFetch("/api/scrap", {}, token.value);
      scrap.value = (sc.data && sc.data.rows) || [];
      const ld = await drumFetch("/api/loadboard?window_ms=1000", {}, token.value);
      board.value = ld.data || { channels: [] };
    }

    async function doLogin() {
      err.value = "";
      busy.value = true;
      try {
        const result = await drumFetch("/api/session/login", {
          method: "POST",
          body: JSON.stringify({ username: username.value, password: password.value }),
        });
        if (result.status !== 200 || !result.data.token) throw new Error(result.data.message || "登录失败");
        token.value = result.data.token;
        display.value = result.data.display_name || username.value;
        sessionStorage.setItem("drumcan_token", token.value);
        sessionStorage.setItem("drumcan_name", display.value);
        await refresh();
      } catch (e) {
        err.value = e.message || String(e);
      } finally {
        busy.value = false;
      }
    }

    async function logout(callApi) {
      if (callApi !== false && token.value) {
        await drumFetch("/api/session/logout", { method: "POST" }, token.value);
      }
      token.value = "";
      display.value = "";
      sessionStorage.removeItem("drumcan_token");
      sessionStorage.removeItem("drumcan_name");
    }

    function body() {
      return {
        channel: form.value.channel,
        arbitration_hex: form.value.arbitration_hex,
        extended: !!form.value.extended,
        brs: Number(form.value.brs),
        brs_data: Number(form.value.brs_data),
        esi: Number(form.value.esi),
        dlc: Number(form.value.dlc),
        payload_hex: form.value.payload_hex,
        remote: !!form.value.remote,
        sequence: Number(form.value.sequence),
        ecu_name: form.value.ecu_name,
        fd: true,
      };
    }

    async function doPreview() {
      err.value = "";
      busy.value = true;
      try {
        const result = await drumFetch("/api/preview", { method: "POST", body: JSON.stringify(body()) }, token.value);
        if (result.status !== 200) throw new Error(result.data.message || "预览失败");
        preview.value = result.data;
      } catch (e) {
        err.value = e.message || String(e);
      } finally {
        busy.value = false;
      }
    }

    async function doFeed() {
      err.value = "";
      busy.value = true;
      try {
        const payload = body();
        payload.idempotency_key = "live-" + payload.sequence + "-" + payload.arbitration_hex + "-" + Date.now();
        const result = await drumFetch("/api/feed", { method: "POST", body: JSON.stringify(payload) }, token.value);
        if (result.status !== 200) throw new Error(result.data.message || "投喂失败");
        preview.value = result.data;
        if (result.data.disposition === "rejected") {
          err.value = (result.data.contest && result.data.contest.note) || "拒写：幂等编号已被另一物理线独占";
        } else {
          form.value.sequence = Number(form.value.sequence || 0) + 1;
        }
        await refresh();
      } catch (e) {
        err.value = e.message || String(e);
      } finally {
        busy.value = false;
      }
    }

    onMounted(refresh);

    return {
      token, display, username, password, err, busy, channels, folio, scrap, board,
      preview, form, util, arb, bytes, doLogin, logout, doPreview, doFeed,
    };
  },
  template: `
  <div v-if="!token" class="auth">
    <div class="auth-box">
      <h1>DRUMCAN</h1>
      <p>车队 CAN FD 录包工作台 · 字段制单屏，不是五页签换皮</p>
      <input v-model="username" placeholder="工号"/>
      <input v-model="password" type="password" placeholder="口令"/>
      <button class="act" :disabled="busy" @click="doLogin">进入录包台</button>
      <p class="err">{{ err }}</p>
    </div>
  </div>
  <div v-else class="bench">
    <div class="bar">
      <div class="brand">鼓罐录包台</div>
      <div>值班 {{ display }}</div>
      <div>总线峰值 {{ util.toFixed ? util.toFixed(2) : util }}%</div>
      <div class="load"><i :style="{ width: Math.min(100, Number(util) || 0) + '%' }"></i></div>
      <button class="ghost" @click="logout">退出</button>
    </div>
    <div class="work">
      <div class="card">
        <h2>CAN 帧投喂 · 字段格</h2>
        <div class="grid2">
          <div>
            <label>通道</label>
            <select v-model="form.channel">
              <option v-for="c in channels" :key="c.name" :value="c.name">{{ c.name }} · {{ c.note || '' }}</option>
            </select>
          </div>
          <div>
            <label>仲裁 ID 十六进制</label>
            <input v-model="form.arbitration_hex"/>
          </div>
          <div>
            <label>DLC</label>
            <input type="number" v-model.number="form.dlc"/>
          </div>
          <div>
            <label>序号</label>
            <input type="number" v-model.number="form.sequence"/>
          </div>
          <div>
            <label>BRS</label>
            <input type="number" v-model.number="form.brs"/>
          </div>
          <div>
            <label>ESI</label>
            <input type="number" v-model.number="form.esi"/>
          </div>
        </div>
        <label>载荷十六进制</label>
        <textarea rows="3" v-model="form.payload_hex"></textarea>
        <div class="row">
          <button class="act" :disabled="busy" @click="doPreview">只解码</button>
          <button class="act" :disabled="busy" @click="doFeed">写入录包</button>
          <span class="err">{{ err }}</span>
        </div>
      </div>
      <div class="card">
        <h2>载荷字节格 / 判定回显</h2>
        <div class="bytes">
          <div v-for="(b,i) in bytes" :key="i" class="byte" :class="{flag: i===0}">{{ b }}</div>
        </div>
        <pre class="dump">{{ preview ? JSON.stringify(preview, null, 2) : '先点只解码或写入录包' }}</pre>
      </div>
    </div>
    <div class="tables">
      <div class="card">
        <h2>正式录包册</h2>
        <table>
          <tr><th>ID</th><th>通道</th><th>仲裁</th><th>DLC</th><th>BRS</th><th>ECU</th><th>幂等编号</th></tr>
          <tr v-for="r in folio" :key="r.id">
            <td>{{ r.id }}</td>
            <td>{{ r.channel }}</td>
            <td>{{ r.arbitration_hex }}</td>
            <td>{{ r.dlc }}</td>
            <td>{{ r.brs }}</td>
            <td>{{ r.ecu_name }}</td>
            <td class="mono key" :title="r.idem_key">{{ r.idem_key }}</td>
          </tr>
        </table>
      </div>
      <div class="card">
        <h2>废帧匣</h2>
        <table>
          <tr><th>ID</th><th>摘要</th><th>时间</th></tr>
          <tr v-for="r in scrap" :key="r.id">
            <td>{{ r.id }}</td>
            <td>{{ r.summary }}</td>
            <td>{{ r.wall_text }}</td>
          </tr>
        </table>
      </div>
    </div>
    <div class="tables">
      <div class="card">
        <h2>总线负载</h2>
        <div v-for="ch in (board.channels || [])" :key="ch.channel" class="chan">
          <div class="chan-head">
            <b>{{ ch.channel }} · {{ ch.note }}</b>
            <span class="lamp" :class="ch.tone">{{ ch.lamp }} {{ ch.load_pct }}%</span>
            <span v-if="ch.exclusive_count" class="badge excl">独享 {{ ch.exclusive_count }} 路</span>
            <span v-if="ch.contest_lost_count" class="badge lost">落选 {{ ch.contest_lost_count }} 次</span>
          </div>
          <div class="track">
            <i class="fill" :class="ch.tone" :style="{ width: Math.min(100, Number(ch.load_pct) || 0) + '%' }"></i>
            <i class="mark" :style="{ left: Math.min(100, Number(ch.threshold_pct) || 0) + '%' }"></i>
          </div>
          <p class="muted">门槛 {{ ch.threshold_pct }}% · 占用 {{ ch.occupied_us }}us · 窗口 {{ ch.window_ms }}ms</p>
        </div>
        <p v-if="!(board.channels || []).length" class="muted">负载板还没有数据。</p>
      </div>
      <div class="card">
        <h2>线道仲裁 · 独享登记</h2>
        <table>
          <tr><th>幂等编号</th><th>独享线</th><th>册页</th><th>时刻</th></tr>
          <tr v-for="l in arb.leases" :key="l.idem_key">
            <td class="mono key" :title="l.idem_key">{{ l.idem_key }}</td>
            <td>{{ l.channel }}</td>
            <td>{{ l.folio_id }}</td>
            <td>{{ l.wall_text }}</td>
          </tr>
          <tr v-if="!arb.leases.length"><td colspan="4" class="muted">还没有独占登记。</td></tr>
        </table>
        <h2>落选拒写</h2>
        <table>
          <tr><th>幂等编号</th><th>落选线</th><th>拒写提示</th><th>时刻</th></tr>
          <tr v-for="(c, i) in arb.contests" :key="i">
            <td class="mono key" :title="c.idem_key">{{ c.idem_key }}</td>
            <td>{{ c.loser_channel }}</td>
            <td>{{ c.note }}</td>
            <td>{{ c.wall_text }}</td>
          </tr>
          <tr v-if="!arb.contests.length"><td colspan="4" class="muted">还没有落选记录。</td></tr>
        </table>
      </div>
    </div>
  </div>
  `,
}).mount("#app");
