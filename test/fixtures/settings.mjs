// 模型分类测试使用与管理器相同的设置形状，不依赖 Node 网关。
export function defaultConfig(){return {enhancements:{smartRouting:false},routing:{economy:{model:'',effort:'low'},balanced:{model:'',effort:'medium'},deep:{model:'',effort:'high'}},classification:{mode:'model',model:'',effort:'low',historyCount:3,fallbackModel:'',fallbackEffort:'medium',showRoute:true}};}
