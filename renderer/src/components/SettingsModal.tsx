/**
 * 系统设置弹窗:左侧导航 + 各页内容
 */
import { Menu, Modal } from 'antd';
import {
  BgColorsOutlined,
  CloudServerOutlined,
  QuestionCircleOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useUIStore } from '../stores';
import { SettingsTab } from '../types';
import ServersPane from './settings/ServersPane';
import ModelsPane from './settings/ModelsPane';
import AppearancePane from './settings/AppearancePane';
import RulesPane from './settings/RulesPane';
import TransferPane from './settings/TransferPane';
import AgentPane from './settings/AgentPane';
import HelpPane from './settings/HelpPane';

const ITEMS = [
  { key: 'servers', icon: <CloudServerOutlined />, label: '服务器配置' },
  { key: 'models', icon: <RobotOutlined />, label: '模型列表' },
  { key: 'appearance', icon: <BgColorsOutlined />, label: '外观' },
  { key: 'transfer', icon: <SwapOutlined />, label: '文件传输' },
  { key: 'agent', icon: <ThunderboltOutlined />, label: 'Agent' },
  { key: 'rules', icon: <SafetyCertificateOutlined />, label: '规则配置' },
  { key: 'help', icon: <QuestionCircleOutlined />, label: '帮助 / 关于' },
];

export default function SettingsModal() {
  const open = useUIStore((s) => s.settingsOpen);
  const tab = useUIStore((s) => s.settingsTab);
  const setOpen = useUIStore((s) => s.setSettingsOpen);
  const setTab = useUIStore((s) => s.setSettingsTab);

  return (
    <Modal
      title="系统设置"
      open={open}
      onCancel={() => setOpen(false)}
      width={920}
      footer={null}
      destroyOnClose={false}
      className="settings-modal"
      styles={{ body: { padding: 0 } }}
    >
      <div className="settings-layout">
        <Menu
          mode="inline"
          selectedKeys={[tab]}
          items={ITEMS}
          className="settings-nav"
          onClick={({ key }) => setTab(key as SettingsTab)}
        />
        <div className="settings-content">
          {tab === 'servers' && <ServersPane />}
          {tab === 'models' && <ModelsPane />}
          {tab === 'appearance' && <AppearancePane />}
          {tab === 'transfer' && <TransferPane />}
          {tab === 'agent' && <AgentPane />}
          {tab === 'rules' && <RulesPane />}
          {tab === 'help' && <HelpPane />}
        </div>
      </div>
    </Modal>
  );
}
