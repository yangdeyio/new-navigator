import { createApp, type Component } from 'vue'
import 'ant-design-vue/dist/reset.css'
import './assets/styles/global.scss'
import App from './App.vue'
import router from './router/route'
import {
  ConfigProvider,
  Menu,
  Button,
  Input,
  Spin,
  Popconfirm,
  Checkbox,
  Modal,
  Dropdown,
  Drawer,
  Select
} from 'ant-design-vue'

const app = createApp(App)

app.use(router)

// antd 组件的 name 在类型上是 string | undefined，运行时恒有值；这里统一兜底跳过
function register(name: string | undefined, component: Component): void {
  if (name) app.component(name, component)
}

register(ConfigProvider.name, ConfigProvider)
register(Menu.name, Menu)
register(Menu.Item.name, Menu.Item)
register(Button.name, Button)
register(Input.name, Input)
register(Input.TextArea.name, Input.TextArea)
register(Input.Password.name, Input.Password)
register(Modal.name, Modal)
register(Spin.name, Spin)
register(Popconfirm.name, Popconfirm)
register(Checkbox.name, Checkbox)
register(Dropdown.name, Dropdown)
register(Drawer.name, Drawer)
register(Select.name, Select)

app.mount('#app')
